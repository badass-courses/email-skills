import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { planWaves, runCli, PAUSE_CHECK } from "../scripts/wave-plan.mjs";

const fx = (n) => fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url));
const load = (n) => JSON.parse(readFileSync(fx(n), "utf8"));
const ids = (r) => r.findings.map((f) => f.id);

test("clean segment: engaged first, hold points between waves, cold cohorts held", () => {
  const r = planWaves(load("segment-pass.json"));
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.waves.map((w) => [w.count, w.buckets]), [
    [3000, ["new_0_30d", "engaged_30d"]],
    [1500, ["engaged_31_60d"]],
    [900, ["engaged_61_90d"]],
  ]);
  assert.deepEqual(r.waves.map((w) => w.holdAfter?.check ?? null), [PAUSE_CHECK, PAUSE_CHECK, null]);
  assert.deepEqual(r.held.map((h) => h.bucket).sort(), ["engaged_91_180d", "engaged_over_180d", "unconfirmed"]);
  assert.equal(r.audience.sendable, 5400);
  assert.equal(r.audience.excluded, 1082);
});

test("burst after silence: wave 1 capped at last volume, growth limited to the ramp multiple", () => {
  const r = planWaves(load("segment-silence.json"));
  assert.equal(r.exitCode, 1);
  assert.ok(ids(r).includes("cadence-reset"));
  assert.equal(r.waves[0].count, 1500);
  for (let i = 1; i < r.waves.length; i++) assert.ok(r.waves[i].count <= r.waves[i - 1].count * 2);
  assert.equal(r.audience.sendable, 5400);
});

test("suppressions built from a subscriber export fail and produce no waves", () => {
  const r = planWaves(load("segment-subscriber-export.json"));
  assert.equal(r.exitCode, 2);
  assert.ok(ids(r).includes("suppression-from-subscriber-export"));
  assert.deepEqual(r.waves, []);
});

test("unrecorded exclusions fail", () => {
  const r = planWaves(load("segment-missing-exclusions.json"));
  assert.equal(r.exitCode, 2);
  assert.deepEqual(r.findings.filter((f) => f.id === "exclusion-missing").map((f) => f.evidence), ["buyers", "refunds"]);
});

test("ambiguous: opens-based buckets and an unknown bucket give review, unknown is held", () => {
  const r = planWaves(load("segment-ambiguous.json"));
  assert.equal(r.exitCode, 1);
  assert.ok(ids(r).includes("engagement-by-opens"));
  assert.ok(ids(r).includes("unknown-bucket"));
  assert.ok(r.held.some((h) => h.bucket === "vip_list"));
});

test("a narrower engagement window holds the older tiers", () => {
  const input = load("segment-pass.json");
  input.options = { engagementWindowDays: 30 };
  const r = planWaves(input);
  assert.deepEqual(r.waves.map((w) => w.count), [3000]);
  assert.ok(r.held.some((h) => h.bucket === "engaged_61_90d"));
});

test("no history warns and leaves waves uncapped", () => {
  const input = load("segment-pass.json");
  delete input.history;
  const r = planWaves(input);
  assert.ok(ids(r).includes("history-unknown"));
  assert.equal(r.waves[0].cap, null);
});

test("maxWaveSize splits a tier", () => {
  const input = load("segment-pass.json");
  input.options = { maxWaveSize: 1000 };
  const r = planWaves(input);
  assert.ok(r.waves.every((w) => w.count <= 1000));
  assert.equal(r.audience.sendable, 5400);
});

test("bad counts fail", () => {
  const input = load("segment-pass.json");
  input.buckets.engaged_30d = -4;
  assert.equal(planWaves(input).exitCode, 2);
});

test("boundary: --live is refused; unreadable input exits 2", () => {
  assert.equal(runCli([fx("segment-pass.json"), "--live"]).exitCode, 2);
  const script = fileURLToPath(new URL("../scripts/wave-plan.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [script, fx("missing.json")], { encoding: "utf8" });
  assert.equal(r.status, 2);
  assert.equal(spawnSync(process.execPath, [script, fx("segment-pass.json")]).status, 0);
});
