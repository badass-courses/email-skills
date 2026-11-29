#!/usr/bin/env node
// Read `postshiba doctor --json` output and print readiness findings.
// Shape: postshiba/postshiba-cli src/doctor.js at d5410f7 (2026-11-28):
//   { ok: boolean, checks: [{ id: "key"|"team"|"cluster"|"sending_domain", ok, detail?, fix? }] }
// Offline only: it reads a file or stdin and never runs the CLI or touches the network.
// Exit 0 = every known check passed, 1 = warnings (unknown or missing checks, ok disagrees), 2 = a failure or unreadable input.
import { readFileSync } from "node:fs";

export const KNOWN = {
  key: "API key works (GET /api/v1/users/me)",
  team: "Team id configured",
  cluster: "Some cluster on the team is sending_ready",
  sending_domain: "Some domain has DKIM and return-path verified",
};

// Doctor's `key` detail is the key owner's email. Never echo it.
const REDACT_DETAIL = new Set(["key"]);

export const NOT_COVERED = [
  "the tenant your caller sends as",
  "that the verified domain is your From domain, in that tenant",
  "a live SMTP credential for that tenant on that cluster",
  "the deployed caller's endpoint and body",
  "webhook coverage and routing",
  "suppression import",
  "warm-up stage",
  "an owned recipient receiving signed mail",
];

export function readDoctor(input) {
  const findings = [];
  if (!input || typeof input !== "object" || !Array.isArray(input.checks)) {
    return { status: "fail", findings: [{ id: "input", status: "fail", message: "not postshiba doctor --json output: expected { ok, checks: [] }" }], not_covered: NOT_COVERED };
  }
  const seen = new Set();
  for (const c of input.checks) {
    if (!c || typeof c.id !== "string" || typeof c.ok !== "boolean") {
      findings.push({ id: "input", status: "warn", message: "check without string id and boolean ok; skipped" });
      continue;
    }
    seen.add(c.id);
    const known = Object.hasOwn(KNOWN, c.id);
    const f = { id: c.id, label: known ? KNOWN[c.id] : "unknown check (newer CLI?)", status: c.ok ? "pass" : "fail" };
    if (c.detail !== undefined) f.detail = REDACT_DETAIL.has(c.id) ? "(redacted)" : String(c.detail);
    if (!c.ok && c.fix) f.fix = String(c.fix);
    if (!known && c.ok) f.status = "warn";
    findings.push(f);
  }
  for (const id of Object.keys(KNOWN)) {
    if (!seen.has(id)) findings.push({ id, label: KNOWN[id], status: "warn", message: "check missing from output; treat as unknown, not passed" });
  }
  const anyFail = findings.some((f) => f.status === "fail");
  const allOk = input.checks.every((c) => c && c.ok === true);
  if (typeof input.ok === "boolean" && input.ok !== allOk) {
    findings.push({ id: "ok", status: "warn", message: `top-level ok=${input.ok} disagrees with the checks` });
  }
  const status = anyFail ? "fail" : findings.some((f) => f.status === "warn") ? "warn" : "pass";
  return {
    status,
    findings,
    note: "doctor passing means provider basics only, never ready to send",
    not_covered: NOT_COVERED,
  };
}

export const exitCode = (status) => ({ pass: 0, warn: 1 }[status] ?? 2);

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes("--live")) {
    console.error("doctor-read is offline only. Run `postshiba doctor --json > doctor.json` yourself, then pass the file.");
    process.exit(2);
  }
  const file = args.find((a) => !a.startsWith("-"));
  let input;
  try {
    input = JSON.parse(readFileSync(file ?? 0, "utf8"));
  } catch (err) {
    console.log(JSON.stringify({ status: "fail", findings: [{ id: "input", status: "fail", message: `unreadable JSON: ${err.message}` }] }, null, 2));
    process.exit(2);
  }
  const out = readDoctor(input);
  console.log(JSON.stringify(out, null, 2));
  process.exit(exitCode(out.status));
}
