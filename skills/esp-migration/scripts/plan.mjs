#!/usr/bin/env node
// Turn a migration inventory into an ordered ESP migration plan: steps, blockers, the
// approvals each step needs, and how to roll each step back.
//
// Harm guarded: a move that loses suppressions, strands a caller on the old ESP, breaks
// transactional mail or cannot be rolled back. Any blocker exits 2, so a CI job or an agent
// cannot treat a blocked plan as ready.
//
// Usage: node plan.mjs <inventory.json>   (or inventory JSON on stdin)
// Prints the plan as JSON. Exit: 0 ready, 1 ready with warnings, 2 blocked.
// The inventory shape is documented in ../references/inventory.md.
import { readFileSync } from "node:fs";

const DAY = 86_400_000;
export const LAUNCH_BUFFER_DAYS = 14; // policy for this skill: no ESP switch within 14 days of a launch window

const blk = (code, detail) => ({ code, detail });
const asList = (x) => (Array.isArray(x) ? x : []);

// Each step: { id, title, blockers: [{code, detail}], warnings: [], approvals: [], rollback, irreversible? }
export function buildPlan(inv, now = new Date()) {
  const steps = [];
  const step = (id, title, fields) => { const s = { id, title, blockers: [], warnings: [], approvals: [], rollback: "", ...fields }; steps.push(s); return s; };
  const t = inv.now ? new Date(inv.now) : now;

  // 1. Timing: never switch ESPs inside (or just before) a launch window.
  const timing = step("timing", "Pick a move window outside any launch", {
    rollback: "Nothing to undo; this step only schedules.",
  });
  for (const w of asList(inv.launch_windows)) {
    const start = new Date(w.start), end = new Date(w.end);
    if (t <= end && t >= new Date(start.getTime() - LAUNCH_BUFFER_DAYS * DAY)) {
      timing.blockers.push(blk("launch_window", `${w.name ?? "launch"} runs ${w.start} to ${w.end}; move after it ends, not within ${LAUNCH_BUFFER_DAYS} days before or during it`));
    }
  }

  // 2. Telemetry before the move: a baseline to compare against and eyes on the cutover.
  const tel = inv.telemetry ?? {};
  const telemetry = step("telemetry", "Baseline telemetry on the old ESP", {
    rollback: "Keep the monitors through cutover and rollback so you can compare both paths.",
  });
  if (!tel.old_esp_events) telemetry.blockers.push(blk("no_old_esp_events", "Old ESP delivery events (bounce, complaint, deferral) are not captured; there is no baseline to compare the new path against"));
  if (!tel.dmarc_rua) telemetry.blockers.push(blk("no_dmarc_rua", "No DMARC aggregate reporting (rua=); you cannot see which source fails alignment during the move"));
  if (!tel.postmaster) telemetry.warnings.push(blk("no_postmaster", "No mailbox-provider postmaster data; reputation changes will show up late"));

  // 3. Inventory of callers: every sender and every contact writer, stale ones included.
  const callers = step("callers-inventory", "Account for every caller that sends or writes contacts", {
    rollback: "Read-only step.",
  });
  for (const c of asList(inv.callers)) {
    if (!c.disposition) callers.blockers.push(blk("caller_without_disposition", `${c.id} (${c.kind ?? "caller"} on ${c.provider}) has no disposition: repoint, remove or keep-until-decommission`));
    if (c.status === "stale" && c.disposition !== "remove" && c.disposition !== "repoint") callers.blockers.push(blk("stale_caller", `${c.id} still writes to ${c.provider} though that path is meant to be retired`));
  }
  if (!asList(inv.callers).length) callers.blockers.push(blk("no_caller_inventory", "No callers listed; search code, env and automations for every ESP SDK, SMTP host and API key"));

  // 4. Credentials: rotate anything leaked before it can keep sending after the move.
  const creds = step("credentials", "Rotate leaked or over-scoped old credentials", {
    approvals: [],
    rollback: "Rotation cannot be undone; issue a new key if a caller was missed, never restore the leaked one.",
    irreversible: true,
  });
  for (const k of asList(inv.credentials)) {
    if (k.leaked && !k.rotated) {
      creds.blockers.push(blk("leaked_credential", `${k.provider} credential at ${k.location} is exposed and not rotated`));
      creds.approvals.push(`Rotate the ${k.provider} credential at ${k.location}`);
    }
  }

  // 5. Suppressions export from every old provider, with provenance.
  const sx = step("suppressions-export", "Export suppressions from every old provider", {
    rollback: "Read-only step. Keep the raw exports privately; they are the provenance record.",
  });
  for (const p of asList(inv.old_providers)) {
    if (!p.suppressions_exported) sx.blockers.push(blk("suppressions_not_exported", `${p.name}: unsubscribes, hard bounces and complaints not exported`));
    else if (p.export_source === "subscriber_export") sx.blockers.push(blk("subscriber_export", `${p.name}: suppressions were rebuilt from a subscriber export, which drops unsubscribes and removed contacts`));
    else if (p.export_complete === false) sx.blockers.push(blk("export_incomplete", `${p.name}: export not fully paginated`));
  }
  if (!asList(inv.old_providers).length) sx.blockers.push(blk("no_old_providers", "No old providers listed"));

  // 6. Normalize and import before any send.
  const sup = inv.suppressions ?? {};
  const si = step("suppressions-import", "Normalize and import suppressions before any send", {
    approvals: ["Import the normalized suppression list into the specified destination account or stream"],
    rollback: "Do not delete imported suppressions to roll back. They are add-only consent and reputation records; keep them on the new ESP and carry new ones back to the old ESP.",
  });
  if (!sup.normalized) si.blockers.push(blk("suppressions_not_normalized", "Run normalize-suppressions.mjs over every export; it must exit 0 or 1"));
  if (!sup.imported) si.blockers.push(blk("suppressions_not_imported", "Suppressions not imported into the new ESP"));
  else if (!sup.readback_verified) si.blockers.push(blk("suppressions_not_verified", "Import not read back: count rows per reason in the new ESP against the normalized counts"));
  if (!sup.shared_optout_store) si.warnings.push(blk("no_shared_optout_store", "While both providers send, new unsubscribes and complaints need one store both send paths check"));

  // 7. Destination readiness. Each ESP has its own account and delivery-event checks.
  const destination = inv.destination ?? {};
  const ready = step("destination-ready", "Prove destination sending and event paths", {
    approvals: ["Approve each destination setting, credential and event route change"],
    rollback: "Disable unused destination resources without affecting the old ESP.",
  });
  if (destination.send_ready !== true) ready.blockers.push(blk("destination_not_ready", "No evidence the destination can send for the intended caller, sender and recipients"));
  if (destination.events_routed !== true) ready.blockers.push(blk("events_not_routed", "No live destination delivery event proven to reach its consumer"));

  // 8. DNS, per domain: fresh DKIM, aligned return-path, DMARC held at its current policy.
  for (const d of asList(inv.domains)) {
    const s = step(`dns:${d.name}`, `Publish destination DKIM and return-path for ${d.name}`, {
      approvals: [`DNS change on ${d.name}: publish the exact DKIM and return-path records required by the destination`],
      rollback: "The new records sit beside the old ESP's; leave the old ESP's DKIM, SPF and return-path records in place until the rollback window closes, then remove only those.",
    });
    if (d.dkim_import_old_key) s.blockers.push(blk("dkim_key_reused", `${d.name}: generate a fresh key at the destination rather than importing the old ESP's private key`));
    if (d.new_dkim_bits != null && d.new_dkim_bits < 2048) s.blockers.push(blk("dkim_weak", `${d.name}: new DKIM key is ${d.new_dkim_bits} bits; use 2048 for RSA (pack policy; RFC 8301 sets a 1024-bit floor)`));
    if (d.new_dkim_bits == null) s.warnings.push(blk("dkim_bits_unknown", `${d.name}: verify the published DKIM key before cutover; record its size if RSA`));
    if (d.dns_collision) s.blockers.push(blk("dns_collision", `${d.name}: the return-path or DKIM name conflicts with an old ESP record; use a non-conflicting name or move the sender to a new subdomain`));
    if (d.dmarc_policy_planned && d.dmarc_policy && d.dmarc_policy_planned !== d.dmarc_policy) s.blockers.push(blk("dmarc_changed_during_move", `${d.name}: DMARC goes ${d.dmarc_policy} → ${d.dmarc_policy_planned} during the move; hold it at ${d.dmarc_policy} until the move settles`));
    if (d.tracking_domain_on_old_esp) s.warnings.push(blk("tracking_domain", `${d.name}: ${d.tracking_domain_on_old_esp} still points at the old ESP's click tracker; links break when that account closes`));
  }
  if (!asList(inv.domains).length) steps.find((x) => x.id === "callers-inventory").blockers.push(blk("no_domains", "No sending domains listed"));

  // 9. Streams: transactional first by default; bulk first needs a stated reason.
  const order = inv.order ?? {};
  const first = order.first ?? "transactional";
  const streams = first === "bulk" ? ["bulk", "transactional"] : ["transactional", "bulk"];
  const present = new Set(asList(inv.domains).flatMap((d) => asList(d.streams)));
  for (const [i, kind] of streams.entries()) {
    if (present.size && !present.has(kind)) continue;
    const s = step(`cutover:${kind}`, `Move ${kind} mail to the new ESP, one slice at a time`, {
      approvals: [`Route the named ${kind} slice to the new ESP, and each later share increase`],
      rollback: "Point the router back at the old ESP for new messages only. Never resend a message already accepted by the new ESP. Keep its event route running for late events.",
    });
    if (i === 0 && first === "bulk" && !order.reason) s.blockers.push(blk("order_without_reason", "Bulk goes first without a stated reason; the default is transactional first"));
  }

  // 10. Callers and webhooks follow the streams.
  const cw = step("callers-and-webhooks", "Repoint callers and replace old ESP webhooks", {
    approvals: ["Deploy each caller change through its normal review path"],
    rollback: "Revert the caller deploy; the old ESP credentials stay live until decommission.",
  });
  for (const w of asList(inv.webhooks)) {
    if (!w.replacement) cw.blockers.push(blk("webhook_unreplaced", `${w.provider} webhook to ${w.consumer} has no destination replacement; its consumer goes blind after cutover`));
  }

  // 11. Warm-up on the new ESP: engaged cohorts first.
  const warm = step("warm-up", "Ramp volume on the new ESP, engaged cohorts first", {
    approvals: ["Each ramp step's volume and cohort"],
    rollback: "Hold or cut the share at the provider that pushes back; the old ESP still carries the rest.",
  });
  if (!inv.warmup?.engaged_cohort_defined) warm.blockers.push(blk("no_engaged_cohort", "Define the engaged cohort (recent clicks, sign-ins or purchases; not opens alone) that goes first"));

  // 12. Decommission the old ESP, only after the rollback window.
  const dec = step("decommission", "Retire the old ESP after the rollback window", {
    approvals: ["Delete old ESP DNS records", "Revoke old ESP credentials", "Close or downgrade the old ESP account"],
    rollback: "Cannot be undone once the account closes: its suppression history, DKIM keys and event logs go with it. Export everything first.",
    irreversible: true,
  });
  for (const a of asList(inv.assets)) {
    if (a.on_old_esp_cdn) dec.blockers.push(blk("assets_on_old_cdn", `${a.count ?? "some"} asset(s) hotlinked from ${a.host}; re-host them before the old account closes`));
  }
  for (const c of asList(inv.callers)) {
    if (c.disposition === "keep-until-decommission") dec.blockers.push(blk("caller_still_on_old_esp", `${c.id} still uses ${c.provider}`));
  }
  if (!inv.rollback_window_days) dec.blockers.push(blk("no_rollback_window", "Set a rollback window (days at 100% before decommission)"));

  const blockers = steps.reduce((n, s) => n + s.blockers.length, 0);
  const warnings = steps.reduce((n, s) => n + s.warnings.length, 0);
  return { ready: blockers === 0, blockers, warnings, first_stream: first, steps, exit: blockers ? 2 : warnings ? 1 : 0 };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const arg = process.argv[2];
  if (arg === "--help" || arg === "-h") { console.error("usage: plan.mjs <inventory.json>  (or JSON on stdin)"); process.exit(0); }
  let inv;
  try { inv = JSON.parse(readFileSync(arg ?? 0, "utf8")); }
  catch (e) { console.log(JSON.stringify({ ready: false, error: "unreadable_inventory", message: e.message })); process.exit(2); }
  const plan = buildPlan(inv);
  const { exit, ...out } = plan;
  console.log(JSON.stringify(out, null, 2));
  process.exit(exit);
}
