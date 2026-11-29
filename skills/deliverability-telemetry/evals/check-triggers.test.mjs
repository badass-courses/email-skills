import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { evaluate, DEFAULTS } from "../scripts/check-triggers.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const script = here("../scripts/check-triggers.mjs");
const quietPath = here("fixtures/counts-quiet.json");
const quiet = () => JSON.parse(readFileSync(quietPath, "utf8"));
const ids = (out) => out.triggers.map((t) => t.id);

test("pass: a quiet day with every source present is green and exits 0", () => {
  const out = evaluate(quiet());
  assert.equal(out.status, "green");
  assert.deepEqual(out.triggers, []);
  assert.equal(out.unknowns.length, 0);
  assert.equal(spawnSync(process.execPath, [script, quietPath]).status, 0);
});

test("acceptance and placement are reported separately", () => {
  const out = evaluate(quiet());
  assert.ok(out.acceptance["gmail.com"].last_24h.acceptance_rate > 0.99);
  assert.ok(out.placement.pri["gmail.com"].pri > 0.9);
  assert.equal(out.placement.postmaster.spam_rate, 0.0004);
});

test("blind: no events and no Postmaster is unknown, never green", () => {
  const out = evaluate(JSON.parse(readFileSync(here("fixtures/counts-blind.json"), "utf8")));
  assert.equal(out.status, "unknown");
  assert.equal(out.exit, 1);
  assert.ok(out.unknowns.some((u) => u.source === "esp_events"));
  assert.ok(out.unknowns.some((u) => u.source === "postmaster:gmail"));
});

test("stale Postmaster data reads as blind", () => {
  const input = quiet();
  input.postmaster.gmail.date = "2026-11-20";
  const out = evaluate(input);
  assert.equal(out.status, "unknown");
});

test("new reason class at 4xx fires and gives an example to cross-check", () => {
  const input = quiet();
  input.providers["yahoo.com"].reasons.push({ line: "421 4.4.2 Connection timed out", count: 7 });
  const out = evaluate(input);
  const t = out.triggers.find((x) => x.id === "new_reason_class");
  assert.equal(t.class, "network_transient");
  assert.equal(t.verdict, "watching");
  assert.equal(out.cross_check.example, "421 4.4.2 Connection timed out");
  assert.equal(out.exit, 1);
});

test("a new 4xx reputation class needs the operator", () => {
  const input = quiet();
  input.providers["gmail.com"].reasons.push({ line: "421-4.7.28 [203.0.113.10] Our system has detected an unusual rate of unsolicited mail originating from your IP address.", count: 40 });
  const out = evaluate(input);
  assert.equal(out.triggers.find((x) => x.id === "new_reason_class").verdict, "needs_operator");
  assert.equal(out.exit, 2);
});

test("any new 5xx fires; a new block 5xx needs the operator", () => {
  const input = quiet();
  input.providers["outlook.com"].reasons.push({ line: "550 5.7.1 Unfortunately, messages from [192.0.2.44] weren't sent. Part of their network is on our block list (S3150).", count: 9 });
  const out = evaluate(input);
  const t = out.triggers.find((x) => x.id === "new_5xx");
  assert.equal(t.class, "block_reputation");
  assert.equal(t.verdict, "needs_operator");
});

test("a known reason with a new wording inside a known class is benign", () => {
  const input = quiet();
  input.providers["gmail.com"].reasons.push({ line: "452 4.2.2 The email account that you tried to reach is over quota", count: 3 });
  const out = evaluate(input);
  assert.deepEqual(ids(out), []);
  input.providers["yahoo.com"].reasons.push({ line: "450 4.7.1 Service temporarily unavailable, greylisting in effect", count: 3 });
  const out2 = evaluate(input);
  assert.deepEqual(out2.triggers.map((t) => [t.id, t.verdict]), [["new_reason", "benign"]]);
  assert.equal(out2.status, "green");
});

test("deferral spike against the provider's own baseline fires, escalating on a reputation reason", () => {
  const input = quiet();
  input.providers["gmail.com"].last_hour.deferred = 250; // 25% vs 0% in the prior 23 h
  input.providers["gmail.com"].last_24h.deferred = 440;
  let out = evaluate(input);
  let t = out.triggers.find((x) => x.id === "deferral_spike");
  assert.equal(t.verdict, "watching");
  input.known_signatures.push("block_reputation|4.7.28|");
  input.providers["gmail.com"].reasons.push({ line: "421-4.7.28 unusual rate of unsolicited mail", count: 240 });
  out = evaluate(input);
  t = out.triggers.find((x) => x.id === "deferral_spike");
  assert.equal(t.verdict, "needs_operator");
});

test("boundary: a spike under the minimum sample does not fire; it is reported as unknown", () => {
  const input = quiet();
  input.providers["yahoo.com"].last_hour = { attempted: 40, accepted: 20, deferred: 20 };
  const out = evaluate(input);
  assert.ok(!ids(out).includes("deferral_spike"));
  assert.ok(out.unknowns.some((u) => u.source === "deferrals:yahoo.com"));
  input.params = { deferral_min_attempted: 20 };
  assert.ok(ids(evaluate(input)).includes("deferral_spike"));
});

test("Gmail spam rate at the cited 0.10% line needs the operator; the ceiling is named", () => {
  assert.equal(DEFAULTS.gmail_spam_rate_line, 0.001);
  const input = quiet();
  input.postmaster.gmail.spam_rate = 0.0012;
  let t = evaluate(input).triggers.find((x) => x.id === "gmail_spam_rate");
  assert.equal(t.verdict, "needs_operator");
  assert.match(t.line_text, /over the 0.10% line/);
  input.postmaster.gmail.spam_rate = 0.0031;
  t = evaluate(input).triggers.find((x) => x.id === "gmail_spam_rate");
  assert.match(t.line_text, /ceiling/);
});

test("Postmaster negative verdict and NEEDS_WORK rows fire", () => {
  const input = quiet();
  input.postmaster.gmail.deliverability_reason = "USER_FEEDBACK_NEGATIVE";
  input.postmaster.gmail.needs_work = ["ONE_CLICK_UNSUBSCRIBE"];
  const out = evaluate(input);
  assert.ok(ids(out).includes("postmaster_verdict"));
  assert.ok(ids(out).includes("postmaster_compliance"));
});

test("hard-bounce rate per send fires at the parameter line", () => {
  const input = quiet();
  input.sends.push({ id: "send-cold", attempted: 5000, hard_bounced: 150 });
  const out = evaluate(input);
  const t = out.triggers.find((x) => x.id === "hard_bounce_rate");
  assert.equal(t.send, "send-cold");
  input.params = { hard_bounce_rate_line: 0.05 };
  assert.ok(!ids(evaluate(input)).includes("hard_bounce_rate"));
});

test("feedback-loop complaints over the line fire for non-Gmail providers", () => {
  const input = quiet();
  input.providers["yahoo.com"].last_24h.complained = 12;
  assert.ok(ids(evaluate(input)).includes("fbl_complaint_rate"));
});

test("Provider Response Index drop against the provider's own median fires watching", () => {
  const input = quiet();
  input.providers["outlook.com"].last_24h.clicked_unique = 80;
  const out = evaluate(input);
  const t = out.triggers.find((x) => x.id === "pri_drop");
  assert.equal(t.provider, "outlook.com");
  assert.equal(t.verdict, "watching");
});

test("PRI without an own baseline is unknown, not a verdict", () => {
  const input = quiet();
  delete input.providers["yahoo.com"].pri_median;
  const out = evaluate(input);
  assert.ok(out.unknowns.some((u) => u.source === "pri:yahoo.com"));
  assert.notEqual(out.status, "green");
});

test("CLI: bad JSON exits 2 with a next step", () => {
  const run = spawnSync(process.execPath, [script], { input: "{not json" });
  assert.equal(run.status, 2);
  assert.match(String(run.stdout), /next/);
});
