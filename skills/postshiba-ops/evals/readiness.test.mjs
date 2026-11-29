import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readiness, exitCode, LINES } from "../scripts/readiness.mjs";

const fx = (n) => fileURLToPath(new URL(`fixtures/${n}`, import.meta.url));
const load = (n) => JSON.parse(readFileSync(fx(n), "utf8"));
const script = fileURLToPath(new URL("../scripts/readiness.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const lineOf = (out, id) => out.lines.find((l) => l.id === id);
const msgs = (l) => l.findings.map((f) => f.message).join(" | ");

test("ready inventory passes all five separate lines", () => {
  const out = readiness(load("inventory-ready.json"));
  assert.equal(out.ready, true);
  assert.deepEqual(out.lines.map((l) => l.id), LINES);
  for (const l of out.lines) assert.equal(l.status, "pass", l.id);
  assert.equal(exitCode(out.status), 0);
});

test("no single line makes it ready: one unknown line blocks ready", () => {
  const inv = load("inventory-ready.json");
  delete inv.post_check;
  const out = readiness(inv);
  assert.equal(out.ready, false);
  assert.equal(lineOf(out, "post_check").status, "unknown");
  assert.equal(exitCode(out.status), 1);
});

test("From domain in another tenant, and body omits tenant", () => {
  const out = readiness(load("inventory-wrong-tenant.json"));
  const p = lineOf(out, "provider_verified");
  assert.equal(p.status, "fail");
  assert.match(msgs(p), /tenant default.*domain_unverified/);
  const c = lineOf(out, "caller_verified");
  assert.equal(c.status, "fail");
  assert.match(msgs(c), /selects tenant default, sender is shop/);
});

test("credential_missing: disabled or wrong-cluster credentials don't count", () => {
  const p = lineOf(readiness(load("inventory-credential-missing.json")), "provider_verified");
  assert.equal(p.status, "fail");
  assert.match(msgs(p), /credential_missing/);
});

test("unknown credential inventory warns, never fails or passes", () => {
  const p = lineOf(readiness(load("inventory-ambiguous.json")), "provider_verified");
  assert.match(msgs(p), /unknown is not absent/);
  assert.notEqual(p.status, "pass");
});

test("webhook gaps: other cluster, disabled, old endpoint missing unsubscribe", () => {
  const w = lineOf(readiness(load("inventory-webhook-gaps.json")), "webhook_routed");
  assert.equal(w.status, "fail");
  assert.match(msgs(w), /missing event types: unsubscribe/);
  assert.equal(w.findings[0].endpoint, "HookOld");
});

test("no covering webhook at all fails", () => {
  const inv = load("inventory-webhook-gaps.json");
  inv.webhooks = inv.webhooks.filter((w) => w.id !== "HookOld");
  const w = lineOf(readiness(inv), "webhook_routed");
  assert.equal(w.status, "fail");
  assert.match(msgs(w), /no enabled endpoint covers tenant shop/);
});

test("webhook down or unproven fails; a HEAD probe is not proof", () => {
  const inv = load("inventory-ready.json");
  inv.webhooks[0].status = "down";
  assert.equal(lineOf(readiness(inv), "webhook_routed").status, "fail");
  inv.webhooks[0].status = "up";
  inv.webhooks[0].proof = "none";
  assert.match(msgs(lineOf(readiness(inv), "webhook_routed")), /HEAD probe is not proof/);
});

test("migrating without suppressions fails; imported DKIM with rp pending warns", () => {
  const p = lineOf(readiness(load("inventory-migrating-no-suppressions.json")), "provider_verified");
  assert.equal(p.status, "fail");
  assert.match(msgs(p), /suppressions imported/);
  assert.ok(p.findings.some((f) => f.status === "warn" && /rp\. is not verified/.test(f.message)));
});

test("default DKIM with rp pending, suspended domain and unready cluster fail", () => {
  const inv = load("inventory-ready.json");
  inv.domains[0].return_path_status = "pending";
  inv.domains[0].suspended = true;
  inv.domains[0].suspended_reason = "unknown_recipients";
  inv.cluster.sending_ready = false;
  const m = msgs(lineOf(readiness(inv), "provider_verified"));
  assert.match(m, /default DKIM needs it/);
  assert.match(m, /suspended \(unknown_recipients\)/);
  assert.match(m, /not sending_ready/);
});

test("ambiguous inventory: sandbox-only, full-access key, send_test, warming IP, unapproved team all warn", () => {
  const out = readiness(load("inventory-ambiguous.json"));
  assert.equal(out.status, "warn");
  assert.equal(out.ready, false);
  const c = lineOf(out, "caller_verified");
  assert.equal(c.status, "warn");
  assert.match(msgs(c), /sandbox/);
  assert.match(msgs(c), /Full access/);
  assert.match(msgs(c), /tested .*sends/);
  assert.equal(lineOf(out, "webhook_routed").status, "warn");
  const p = msgs(lineOf(out, "provider_verified"));
  assert.match(p, /warming/);
  assert.match(p, /held by deferrals/);
  assert.match(p, /kyc_required/);
  assert.equal(lineOf(out, "recipient_verified").status, "unknown");
});

test("recipient: not owned or DKIM failing fails", () => {
  const inv = load("inventory-ready.json");
  inv.recipient.owned = false;
  inv.recipient.dkim = "fail";
  const r = lineOf(readiness(inv), "recipient_verified");
  assert.equal(r.status, "fail");
});

test("Support key on the send path fails the caller line", () => {
  const inv = load("inventory-ready.json");
  inv.caller.key_scope = "support";
  assert.equal(lineOf(readiness(inv), "caller_verified").status, "fail");
});

test("empty inventory is unknown everywhere, never green", () => {
  const out = readiness(load("inventory-empty.json"));
  assert.equal(out.ready, false);
  for (const l of out.lines) assert.notEqual(l.status, "pass", l.id);
  assert.equal(exitCode(out.status), 1);
});

test("non-object input fails", () => {
  assert.equal(readiness([]).status, "fail");
  assert.equal(readiness(null).status, "fail");
});

test("CLI: exit codes and --live refusal", () => {
  assert.equal(run(fx("inventory-ready.json")).status, 0);
  assert.equal(run(fx("inventory-ambiguous.json")).status, 1);
  assert.equal(run(fx("inventory-wrong-tenant.json")).status, 2);
  const live = run("--live", fx("inventory-ready.json"));
  assert.equal(live.status, 2);
  assert.match(live.stderr, /offline only/);
});
