import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildPlan } from "../scripts/plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const inv = (f) => JSON.parse(readFileSync(join(here, "fixtures", "inventory", f), "utf8"));
const script = join(here, "..", "scripts", "plan.mjs");
const codes = (plan) => plan.steps.flatMap((s) => s.blockers.map((b) => b.code));
const stepOf = (plan, code) => plan.steps.find((s) => s.blockers.some((b) => b.code === code))?.id;

test("pass: a complete inventory is ready, in the expected order", () => {
  const plan = buildPlan(inv("ready.json"));
  assert.equal(plan.exit, 0);
  assert.equal(plan.ready, true);
  const ids = plan.steps.map((s) => s.id);
  // Telemetry and suppressions before DNS and any cutover; transactional before bulk; decommission last.
  assert.ok(ids.indexOf("telemetry") < ids.indexOf("suppressions-import"));
  assert.ok(ids.indexOf("suppressions-import") < ids.indexOf("cutover:transactional"));
  assert.ok(ids.indexOf("cutover:transactional") < ids.indexOf("cutover:bulk"));
  assert.ok(ids.indexOf("cutover:bulk") < ids.indexOf("callers-and-webhooks"));
  assert.equal(ids.at(-1), "decommission");
  for (const s of plan.steps) assert.ok(s.rollback.length > 0, `${s.id} has a rollback`);
});

test("every named failure blocks at the step that owns it", () => {
  const plan = buildPlan(inv("blocked.json"));
  assert.equal(plan.exit, 2);
  assert.equal(plan.ready, false);
  const want = {
    launch_window: "timing",
    no_old_esp_events: "telemetry",
    no_dmarc_rua: "telemetry",
    stale_caller: "callers-inventory",
    caller_without_disposition: "callers-inventory",
    leaked_credential: "credentials",
    subscriber_export: "suppressions-export",
    suppressions_not_exported: "suppressions-export",
    suppressions_not_normalized: "suppressions-import",
    suppressions_not_imported: "suppressions-import",
    destination_not_ready: "destination-ready",
    events_not_routed: "destination-ready",
    dkim_key_reused: "dns:example.net",
    dkim_weak: "dns:example.net",
    dns_collision: "dns:example.net",
    dmarc_changed_during_move: "dns:example.net",
    order_without_reason: "cutover:bulk",
    webhook_unreplaced: "callers-and-webhooks",
    no_engaged_cohort: "warm-up",
    assets_on_old_cdn: "decommission",
    caller_still_on_old_esp: "decommission",
    no_rollback_window: "decommission",
  };
  for (const [code, step] of Object.entries(want)) assert.equal(stepOf(plan, code), step, code);
  assert.equal(plan.blockers, Object.keys(want).length);
  // Leaked credential needs a named approval; rotation and decommission are irreversible.
  const creds = plan.steps.find((s) => s.id === "credentials");
  assert.equal(creds.approvals.length, 1);
  assert.equal(creds.irreversible, true);
  assert.equal(plan.steps.find((s) => s.id === "decommission").irreversible, true);
});

test("ambiguous: bulk first is allowed with a stated reason, warnings only", () => {
  const plan = buildPlan(inv("bulk-first-with-reason.json"));
  assert.equal(plan.exit, 1);
  assert.equal(plan.first_stream, "bulk");
  assert.ok(!codes(plan).includes("order_without_reason"));
  const ids = plan.steps.map((s) => s.id);
  assert.ok(ids.indexOf("cutover:bulk") < ids.indexOf("cutover:transactional"));
  assert.ok(plan.steps.some((s) => s.warnings.some((w) => w.code === "dkim_bits_unknown")));
});

test("an empty inventory is blocked, not ready", () => {
  const plan = buildPlan({ now: "2027-01-01T00:00:00Z" });
  assert.equal(plan.exit, 2);
  for (const c of ["no_caller_inventory", "no_old_providers", "no_domains", "no_rollback_window"]) assert.ok(codes(plan).includes(c), c);
});

test("boundary: the launch buffer starts 14 days before the window", () => {
  const base = { ...inv("ready.json"), launch_windows: [{ name: "l", start: "2027-03-15T00:00:00Z", end: "2027-03-20T00:00:00Z" }] };
  assert.ok(!codes(buildPlan({ ...base, now: "2027-02-28T23:59:59Z" })).includes("launch_window"));
  assert.ok(codes(buildPlan({ ...base, now: "2027-03-01T00:00:00Z" })).includes("launch_window"));
  assert.ok(codes(buildPlan({ ...base, now: "2027-03-20T00:00:00Z" })).includes("launch_window"));
  assert.ok(!codes(buildPlan({ ...base, now: "2027-03-20T00:00:01Z" })).includes("launch_window"));
});

test("CLI: exit codes and unreadable input", () => {
  const ok = spawnSync(process.execPath, [script, join(here, "fixtures", "inventory", "ready.json")], { encoding: "utf8" });
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(ok.stdout).ready, true);
  const bad = spawnSync(process.execPath, [script], { input: "not json", encoding: "utf8" });
  assert.equal(bad.status, 2);
  assert.equal(JSON.parse(bad.stdout).error, "unreadable_inventory");
});
