#!/usr/bin/env node
// Read a PostShiba sender inventory (JSON, shape in references/readiness.md) and print five separate
// readiness lines: provider verified, caller verified, recipient verified, webhook routed, post-check.
// None of them alone means ready. A missing section is "unknown", never "pass".
// Offline only. Exit 0 = all five pass, 1 = warnings or unknowns, 2 = any line fails or input unreadable.
import { readFileSync } from "node:fs";

export const LINES = ["provider_verified", "caller_verified", "recipient_verified", "webhook_routed", "post_check"];
export const REQUIRED_EVENTS = ["bounce", "dropped", "spamreport", "unsubscribe"];
const RANK = { pass: 0, unknown: 1, warn: 2, fail: 3 };

function roll(findings, emptyStatus = "pass") {
  if (findings.length === 0) return emptyStatus;
  return findings.reduce((worst, f) => (RANK[f.status] > RANK[worst] ? f.status : worst), "pass");
}
const line = (id, findings, emptyStatus) => ({ id, status: roll(findings, emptyStatus), findings });
const tenantOf = (s) => (s?.tenant ? String(s.tenant) : "default");

export function providerLine(inv) {
  const f = [];
  const s = inv.sender ?? {};
  const tenant = tenantOf(s);
  if (!inv.cluster) f.push({ status: "unknown", message: "no cluster in inventory" });
  else {
    if (s.cluster_id && inv.cluster.id && s.cluster_id !== inv.cluster.id) f.push({ status: "fail", message: `inventory cluster ${inv.cluster.id} is not the sender's cluster ${s.cluster_id}` });
    if (inv.cluster.sending_ready !== true) f.push({ status: "fail", message: "cluster is not sending_ready" });
  }
  if (!Array.isArray(inv.domains)) f.push({ status: "unknown", message: "no domains in inventory" });
  else if (!s.from_domain) f.push({ status: "unknown", message: "sender.from_domain not set" });
  else {
    const d = inv.domains.find((x) => String(x.name).toLowerCase() === String(s.from_domain).toLowerCase());
    if (!d) f.push({ status: "fail", message: `From domain ${s.from_domain} is not a sending domain on the team` });
    else {
      if (tenantOf(d) !== tenant) f.push({ status: "fail", message: `From domain is in tenant ${tenantOf(d)}, sender uses ${tenant}: sends return domain_unverified` });
      if (d.dkim_status !== "verified") f.push({ status: "fail", message: `dkim_status is ${d.dkim_status ?? "missing"}` });
      if (d.return_path_status !== "verified") {
        if (d.dkim_manual) f.push({ status: "warn", message: "imported DKIM can send, but rp. is not verified, so bounces land on the provider's zone" });
        else f.push({ status: "fail", message: `return_path_status is ${d.return_path_status ?? "missing"}; default DKIM needs it` });
      }
      if (d.suspended) f.push({ status: "fail", message: `domain suspended${d.suspended_reason ? ` (${d.suspended_reason})` : ""}` });
    }
  }
  const cred = inv.credentials;
  if (!cred || cred.inventory === "unknown") {
    f.push({ status: "warn", message: "credential inventory unknown (the API has no list); unknown is not absent. Confirm a known live credential before creating one" });
  } else {
    const live = (cred.items ?? []).find((c) => c.state === "live" && tenantOf(c) === tenant && (!s.cluster_id || c.cluster_id === s.cluster_id));
    if (!live) f.push({ status: "fail", message: `no live SMTP credential for tenant ${tenant} on the sender's cluster: expect credential_missing` });
  }
  if (s.migrating_from_esp) {
    if (inv.suppressions?.imported !== true) f.push({ status: "fail", message: "migrating sender without the old provider's suppressions imported" });
    else if (inv.suppressions.reasons_preserved === false) f.push({ status: "warn", message: "suppressions imported as manual; original reasons lost" });
  }
  const w = inv.warmup;
  if (w?.ip === "dedicated" && w.state === "warming") f.push({ status: "warn", message: "dedicated IP still warming; follow the ramp" });
  if (w?.warmup_hold) f.push({ status: "warn", message: `warm-up held by ${w.warmup_hold}` });
  if (inv.account?.production_approved === false) f.push({ status: "warn", message: "team not production-approved: only team members and live inboxes can receive (else kyc_required)" });
  return line("provider_verified", f);
}

export function callerLine(inv) {
  const c = inv.caller;
  const s = inv.sender ?? {};
  if (!c || !c.tested_at) return line("caller_verified", [{ status: "unknown", message: "deployed caller not tested" }]);
  const f = [];
  const tenant = tenantOf(s);
  const bodyTenant = c.tenant_in_body ? String(c.tenant_in_body) : "default";
  if (bodyTenant !== tenant) f.push({ status: "fail", message: `deployed body selects tenant ${bodyTenant}, sender is ${tenant}` });
  if (s.endpoint && c.endpoint && s.endpoint !== c.endpoint) f.push({ status: "warn", message: `tested ${c.endpoint}, deployed caller uses ${s.endpoint}` });
  if (c.key_scope === "support") f.push({ status: "fail", message: "Support key cannot send" });
  if (c.key_scope === "full_access") f.push({ status: "warn", message: "Full access key on the send path; use Send only" });
  if (c.result === "error") f.push({ status: "fail", message: `test send errored${c.error ? `: ${c.error}` : ""}` });
  else if (c.result === "sandbox_ok") f.push({ status: "warn", message: "sandbox passed every gate, but nothing was injected" });
  else if (c.result !== "queued") f.push({ status: "unknown", message: "no test result recorded" });
  return line("caller_verified", f);
}

export function recipientLine(inv) {
  const r = inv.recipient;
  if (!r || !r.checked_at) return line("recipient_verified", [{ status: "unknown", message: "no owned recipient checked" }]);
  const f = [];
  if (r.owned !== true) f.push({ status: "fail", message: "recipient is not an owned address" });
  if (r.received !== true) f.push({ status: "fail", message: "message not received" });
  if (r.dkim !== "pass") f.push({ status: "fail", message: `DKIM ${r.dkim ?? "not checked"}` });
  if (r.dkim_domain_aligned === false) f.push({ status: "warn", message: "DKIM passed but not aligned with From" });
  if (f.length === 0) f.push({ status: "pass", message: "arrival proven; inbox placement is a separate check" });
  return line("recipient_verified", f);
}

export function covers(w, s) {
  if (w.enabled === false) return false;
  if (w.scope === "team") return true;
  if (w.scope === "cluster") return Boolean(s.cluster_id) && w.cluster_id === s.cluster_id;
  if (w.scope === "tenant") return w.tenant_id === tenantOf(s);
  return false;
}

export function webhookLine(inv) {
  if (!Array.isArray(inv.webhooks)) return line("webhook_routed", [{ status: "unknown", message: "no webhook inventory" }]);
  const s = inv.sender ?? {};
  const covering = inv.webhooks.filter((w) => covers(w, s));
  if (covering.length === 0) return line("webhook_routed", [{ status: "fail", message: `no enabled endpoint covers tenant ${tenantOf(s)} on the sender's cluster` }]);
  const graded = covering.map((w) => {
    const f = [];
    const missing = REQUIRED_EVENTS.filter((e) => !(w.event_types ?? []).includes(e));
    if (missing.length) f.push({ status: "fail", message: `missing event types: ${missing.join(", ")}` });
    if (w.status === "down") f.push({ status: "fail", message: "endpoint is down; events are queuing" });
    if (w.signature_verified !== true) f.push({ status: "fail", message: "receiver has not verified a signature" });
    if (w.proof === "send_test") f.push({ status: "warn", message: "only a send_test sample reached the receiver; no real event yet" });
    else if (w.proof !== "real_event") f.push({ status: "fail", message: "no delivered event proven (a reachable URL or HEAD probe is not proof)" });
    return { w, f, status: roll(f) };
  });
  graded.sort((a, b) => RANK[a.status] - RANK[b.status]);
  const best = graded[0];
  return line("webhook_routed", best.f.map((x) => ({ ...x, endpoint: best.w.id ?? best.w.scope })));
}

export function postCheckLine(inv) {
  const p = inv.post_check;
  if (!p || p.passed === null || p.passed === undefined) return line("post_check", [{ status: "unknown", message: "post-check not run" }]);
  return line("post_check", [{ status: p.passed ? "pass" : "fail", message: p.what ? String(p.what) : p.passed ? "post-check passed" : "post-check failed" }]);
}

export function readiness(inv) {
  if (!inv || typeof inv !== "object" || Array.isArray(inv)) {
    return { ready: false, status: "fail", lines: [], error: "inventory must be a JSON object" };
  }
  const lines = [providerLine(inv), callerLine(inv), recipientLine(inv), webhookLine(inv), postCheckLine(inv)];
  const status = lines.some((l) => l.status === "fail") ? "fail" : lines.every((l) => l.status === "pass") ? "pass" : "warn";
  return { ready: status === "pass", status, lines, note: "each line is separate evidence; none alone means ready to send" };
}

export const exitCode = (status) => ({ pass: 0, warn: 1 }[status] ?? 2);

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  if (args.includes("--live")) {
    console.error("readiness is offline only. Build the inventory from provider reads first (references/readiness.md), then pass the file.");
    process.exit(2);
  }
  const file = args.find((a) => !a.startsWith("-"));
  let inv;
  try {
    inv = JSON.parse(readFileSync(file ?? 0, "utf8"));
  } catch (err) {
    console.log(JSON.stringify({ ready: false, status: "fail", error: `unreadable JSON: ${err.message}` }, null, 2));
    process.exit(2);
  }
  const out = readiness(inv);
  console.log(JSON.stringify(out, null, 2));
  process.exit(exitCode(out.status));
}
