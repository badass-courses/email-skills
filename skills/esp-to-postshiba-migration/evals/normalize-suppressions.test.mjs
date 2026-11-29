import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  normalize, detectFormat, parseExport, mergeRows, toPostshibaImport,
  normalizeTime, normalizeAddress, IMPORT_BATCH_MAX,
} from "../scripts/normalize-suppressions.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fx = (f) => join(here, "fixtures", "suppressions", f);
const input = (f, format) => ({ label: f, text: readFileSync(fx(f), "utf8"), format });
const script = join(here, "..", "scripts", "normalize-suppressions.mjs");
const byAddr = (records) => Object.fromEntries(records.map((r) => [r.address, r]));

test("detects every supported export type from its shape", () => {
  const cases = {
    "resend-suppressions.json": "resend-suppressions",
    "resend-contacts.json": "resend-contacts",
    "ses-suppressed-destinations.json": "ses-suppressed-destinations",
    "postmark-suppressions-dump.json": "postmark-suppressions-dump",
    "loops-contacts.csv": "loops-contacts-csv",
    "loops-suppression-check.jsonl": "loops-suppression-check",
    "generic-suppressions.csv": "suppression-csv",
  };
  for (const [f, want] of Object.entries(cases)) assert.equal(detectFormat(readFileSync(fx(f), "utf8")), want, f);
});

test("pass: merges every provider, strongest reason wins, provenance kept", () => {
  const res = normalize([
    "resend-suppressions.json", "resend-contacts.json", "ses-suppressed-destinations.json",
    "postmark-suppressions-dump.json", "loops-contacts.csv", "loops-suppression-check.jsonl", "generic-suppressions.csv",
  ].map((f) => input(f)));
  const r = byAddr(res.records);
  // ada: Resend bounce + Resend unsubscribed + SES complaint → spamreport, three provenance rows.
  assert.equal(r["ada@example.com"].reason, "spamreport");
  assert.equal(r["ada@example.com"].source, "ses-suppressed-destinations");
  assert.equal(r["ada@example.com"].provenance.length, 3);
  // Mixed case lowercased; Resend complaint → spamreport.
  assert.equal(r["grace@example.net"].reason, "spamreport");
  // Postmark: ManualSuppression from Recipient is an unsubscribe, from Customer is manual.
  assert.equal(r["frances+news@example.net"].reason, "unsubscribe");
  assert.equal(r["linus@example.org"].reason, "manual");
  // first_seen is the earliest time across sources (Postmark row predates Resend's).
  assert.equal(r["linus@example.org"].first_seen, "2026-06-01T13:00:00.000Z");
  // Loops: Subscribed=false (any case) is an unsubscribe; true rows are not suppressions.
  assert.equal(r["alan@example.com"].reason, "unsubscribe");
  assert.equal(r["barbara@example.com"].reason, "unsubscribe");
  assert.equal(r["joan@example.org"], undefined);
  // Loops suppression check gives no reason → manual.
  assert.equal(r["radia@example.com"].reason, "manual");
  // Generic export vocabulary.
  assert.equal(r["hedy@example.com"].reason, "unsubscribe");
  assert.equal(r["katherine@example.net"].reason, "spamreport");
  assert.equal(r["mary@example.org"].reason, "bounce");
  for (const rec of res.records) assert.deepEqual(Object.keys(rec), ["address", "reason", "source", "first_seen", "provenance"]);
  assert.equal(res.summary.merged_duplicates, 3);
  // Warnings only: a skipped soft bounce and a plus address.
  assert.equal(res.exit, 1);
  assert.deepEqual(res.findings.map((f) => f.code).sort(), ["plus_addresses", "soft_bounce_skipped"]);
  assert.equal(r["annie@example.com"], undefined, "soft bounce is not a suppression");
});

test("warns when no input carries unsubscribes (SES alone omits them)", () => {
  const res = normalize([input("ses-suppressed-destinations.json")]);
  assert.equal(res.exit, 1);
  assert.ok(res.findings.some((f) => f.code === "no_unsubscribe_source"));
});

test("clean single source exits 0", () => {
  const res = normalize([input("resend-contacts.json")]);
  assert.equal(res.exit, 0, JSON.stringify(res.findings));
  assert.equal(res.records.length, 2);
});

test("failure: unclassifiable Postmark row exits 2", () => {
  const res = normalize([input("unclassifiable-postmark.json")]);
  assert.equal(res.exit, 2);
  assert.ok(res.findings.some((f) => f.code === "unclassifiable_row" && f.row === 2));
});

test("failure: unknown CSV reason exits 2", () => {
  const res = normalize([input("unclassifiable-reason.csv")]);
  assert.equal(res.exit, 2);
  assert.ok(res.findings.some((f) => f.code === "unclassifiable_row"));
});

test("failure: a subscriber export is refused, even when forced as a suppression CSV", () => {
  const auto = normalize([input("subscriber-export.csv")]);
  assert.equal(auto.exit, 2);
  assert.ok(auto.findings.some((f) => f.code === "unknown_format"));
  const forced = normalize([input("subscriber-export.csv", "suppression-csv")]);
  assert.equal(forced.exit, 2);
  assert.ok(forced.findings.some((f) => f.code === "subscriber_export"));
  const forcedLoops = normalize([input("subscriber-export.csv", "loops-contacts-csv")]);
  assert.ok(forcedLoops.findings.some((f) => f.code === "subscriber_export"));
});

test("failure: invalid address exits 2", () => {
  const res = normalize([input("invalid-address.csv")]);
  assert.equal(res.exit, 2);
  assert.ok(res.findings.some((f) => f.code === "invalid_address"));
});

test("ambiguous: rows with both origin and unsubscribed are not guessed", () => {
  assert.equal(detectFormat(readFileSync(fx("ambiguous.json"), "utf8")), null);
  const res = normalize([input("ambiguous.json")]);
  assert.equal(res.exit, 2);
  assert.ok(res.findings[0].hint.includes("resend-suppressions"));
  // An explicit export type resolves it.
  const forced = normalize([input("ambiguous.json", "resend-suppressions")]);
  assert.equal(forced.records[0].reason, "bounce");
});

test("PostShiba import bodies: one reason per body, tenant_id when given", () => {
  const res = normalize([input("resend-suppressions.json"), input("resend-contacts.json")]);
  const bodies = toPostshibaImport(res.records, "tenant-a");
  assert.deepEqual(bodies.map((b) => b.reason), ["spamreport", "unsubscribe", "manual"]);
  for (const b of bodies) {
    assert.equal(b.tenant_id, "tenant-a");
    assert.ok(["bounce", "spamreport", "unsubscribe", "manual"].includes(b.reason));
  }
  assert.equal(toPostshibaImport(res.records)[0].tenant_id, undefined);
});

test("boundary: import bodies split at exactly 10,000 addresses", () => {
  const rows = Array.from({ length: IMPORT_BATCH_MAX + 1 }, (_, i) => ({ address: `u${i}@example.com`, reason: "bounce", at: null, provenance: { export: "suppression-csv" } }));
  const bodies = toPostshibaImport(mergeRows(rows));
  assert.deepEqual(bodies.map((b) => b.emails.length), [IMPORT_BATCH_MAX, 1]);
});

test("boundary: CLI prints nothing on stdout when it fails, so a partial list cannot be piped to an import", () => {
  const bad = spawnSync(process.execPath, [script, fx("resend-contacts.json"), fx("unclassifiable-reason.csv")], { encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(bad.stdout, "");
  assert.equal(JSON.parse(bad.stderr).ok, false);
  const good = spawnSync(process.execPath, [script, "--format", "postshiba", fx("resend-contacts.json")], { encoding: "utf8" });
  assert.equal(good.status, 0);
  assert.deepEqual(JSON.parse(good.stdout.trim()), { emails: ["ada@example.com", "margaret@example.net"], reason: "unsubscribe" });
});

test("time and address normalization", () => {
  assert.equal(normalizeTime("2026-10-06 23:47:56.678+00"), "2026-10-06T23:47:56.678Z");
  assert.equal(normalizeTime(1754000000), "2025-07-31T22:13:20.000Z");
  assert.equal(normalizeTime("2026-07-01T08:00:00-05:00"), "2026-07-01T13:00:00.000Z");
  assert.equal(normalizeTime("not a date"), null);
  assert.equal(normalizeAddress("  Ada@Example.COM "), "ada@example.com");
  assert.equal(normalizeAddress("nope"), null);
  assert.equal(parseExport("{}", "made-up", "x").findings[0].code, "unknown_format");
});
