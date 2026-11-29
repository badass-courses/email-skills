import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readDoctor, exitCode } from "../scripts/doctor-read.mjs";

const fx = (n) => fileURLToPath(new URL(`fixtures/${n}`, import.meta.url));
const load = (n) => JSON.parse(readFileSync(fx(n), "utf8"));
const script = fileURLToPath(new URL("../scripts/doctor-read.mjs", import.meta.url));
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

test("all four checks passing reads as pass, still not ready", () => {
  const out = readDoctor(load("doctor-pass.json"));
  assert.equal(out.status, "pass");
  assert.equal(exitCode(out.status), 0);
  assert.match(out.note, /never ready to send/);
  assert.ok(out.not_covered.some((s) => /tenant/.test(s)));
});

test("never echoes the key owner's email", () => {
  const out = readDoctor(load("doctor-pass.json"));
  const key = out.findings.find((f) => f.id === "key");
  assert.equal(key.detail, "(redacted)");
  assert.doesNotMatch(JSON.stringify(out), /operator@example\.com/);
});

test("missing key fails every check with its fix", () => {
  const out = readDoctor(load("doctor-no-key.json"));
  assert.equal(out.status, "fail");
  assert.equal(exitCode(out.status), 2);
  assert.equal(out.findings.filter((f) => f.status === "fail").length, 4);
  assert.equal(out.findings.find((f) => f.id === "key").fix, "postshiba login");
});

test("no verified domain fails sending_domain only", () => {
  const out = readDoctor(load("doctor-no-domain.json"));
  assert.equal(out.status, "fail");
  const failing = out.findings.filter((f) => f.status === "fail").map((f) => f.id);
  assert.deepEqual(failing, ["sending_domain"]);
});

test("ambiguous: unknown check, missing check and ok disagreement warn", () => {
  const out = readDoctor(load("doctor-ambiguous.json"));
  assert.equal(out.status, "warn");
  assert.equal(exitCode(out.status), 1);
  assert.equal(out.findings.find((f) => f.id === "webhook").status, "warn");
  assert.match(out.findings.find((f) => f.id === "sending_domain").message, /missing/);
});

test("ok:true with a failing check is a failure, not a pass", () => {
  const input = load("doctor-no-domain.json");
  input.ok = true;
  const out = readDoctor(input);
  assert.equal(out.status, "fail");
  assert.ok(out.findings.some((f) => f.id === "ok" && f.status === "warn"));
});

test("input that is not doctor output fails", () => {
  const out = readDoctor(load("doctor-not-doctor.json"));
  assert.equal(out.status, "fail");
});

test("CLI: exit codes follow status", () => {
  assert.equal(run(fx("doctor-pass.json")).status, 0);
  assert.equal(run(fx("doctor-ambiguous.json")).status, 1);
  assert.equal(run(fx("doctor-no-key.json")).status, 2);
});

test("boundary: refuses --live and never runs the CLI", () => {
  const r = run("--live", fx("doctor-pass.json"));
  assert.equal(r.status, 2);
  assert.match(r.stderr, /offline only/);
  assert.equal(r.stdout, "");
});
