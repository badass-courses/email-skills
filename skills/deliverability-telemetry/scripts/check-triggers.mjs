#!/usr/bin/env node
// Fire deliverability triggers from event counts. Input: JSON (file or stdin),
// shape in references/triggers.md. Output: JSON with acceptance and placement
// kept apart, fired triggers, blind spots, and report lines.
// Exit: 0 green (nothing fired, nothing blind), 1 watching or unknown, 2 needs the operator.
// Offline only: it reads counts you already exported.
import { readFileSync } from "node:fs";
import { classifyReply } from "./classify-reply.mjs";

// Every default carries its source. "starting construction" means no standard or
// receiver publishes the number; replace it with your own baseline and spread.
export const DEFAULTS = {
  // Google Email sender guidelines (support.google.com/a/answer/81126, opened 2026-11-29):
  // keep the Postmaster spam rate below 0.10%, never reach 0.30%. The Postmaster
  // v2 SPAM_RATE_HIGH verdict also fires above 0.1%.
  gmail_spam_rate_line: 0.001,
  gmail_spam_rate_ceiling: 0.003,
  // Applied to feedback-loop complaint rates from other providers. Yahoo publishes
  // 0.3% as its ceiling (senders.yahooinc.com/best-practices, opened 2026-11-29);
  // the line borrows Google's 0.10% hold level. FBL counts undercount complaints.
  fbl_complaint_rate_line: 0.001,
  // No receiver publishes an acceptable bounce rate. 2% per send was the pause
  // line observed in one deployment. Set your own.
  hard_bounce_rate_line: 0.02,
  send_min_attempted: 200, // starting construction
  // Deferral spike: last hour against the rest of the 24 h window, same provider.
  deferral_spike_factor: 3, // starting construction
  deferral_rate_floor: 0.1, // 10% in 1 h, the spike line observed in one deployment
  deferral_min_attempted: 100, // starting construction: below this the rate is noise
  // Provider Response Index (808enzo/chappie): no benchmark exists; compare to the
  // provider's own median. Fire below ratio x median.
  pri_drop_ratio: 0.7, // starting construction
  pri_min_accepted: 500, // starting construction
  postmaster_max_age_days: 3, // Postmaster data lags; older than this reads as blind
};

const RANK = { benign: 0, watching: 1, unknown: 1, needs_operator: 2 };
const rate = (n, d) => (d > 0 ? n / d : null);
const pct = (x) => (x === null || x === undefined ? "n/a" : `${(x * 100).toFixed(2)}%`);

function isGmail(name) {
  return /^(gmail|google)(\.com)?$|googlemail/i.test(name);
}

export function evaluate(input, overrides = {}) {
  const p = { ...DEFAULTS, ...(input.params ?? {}), ...overrides };
  const providers = input.providers ?? {};
  const known = (input.known_signatures ?? []).map((s) => String(s).toLowerCase());
  const knownClasses = new Set(known.map((s) => s.split("|")[0]));
  const triggers = [];
  const unknowns = [];
  const acceptance = {};
  const placement = { pri: {}, postmaster: null };

  if (Object.keys(providers).length === 0) {
    unknowns.push({ source: "esp_events", why: "no per-provider event counts; acceptance is unread" });
  }

  // Acceptance: per provider, last hour and 24 h.
  let totalAccepted = 0, totalClicked = 0;
  for (const [name, prov] of Object.entries(providers)) {
    const h = prov.last_hour ?? {};
    const d = prov.last_24h ?? {};
    acceptance[name] = {
      last_hour: { attempted: h.attempted ?? 0, deferral_rate: rate(h.deferred ?? 0, h.attempted ?? 0), hard_bounce_rate: rate(h.hard_bounced ?? 0, h.attempted ?? 0) },
      last_24h: { attempted: d.attempted ?? 0, acceptance_rate: rate(d.accepted ?? 0, d.attempted ?? 0), deferral_rate: rate(d.deferred ?? 0, d.attempted ?? 0) },
    };
    if (d.accepted) totalAccepted += d.accepted;
    if (d.clicked_unique) totalClicked += d.clicked_unique;

    // Deferral spike against the prior 23 h of the same provider.
    const ha = h.attempted ?? 0;
    const hr = rate(h.deferred ?? 0, ha);
    const restA = (d.attempted ?? 0) - ha;
    const restD = (d.deferred ?? 0) - (h.deferred ?? 0);
    const base = restA > 0 ? Math.max(0, restD) / restA : null;
    if (ha < p.deferral_min_attempted) {
      if (ha > 0 && hr >= p.deferral_rate_floor) {
        unknowns.push({ source: `deferrals:${name}`, why: `deferral rate ${pct(hr)} on ${ha} attempts, under the ${p.deferral_min_attempted} minimum sample` });
      }
    } else if (hr !== null) {
      const line = Math.max(p.deferral_rate_floor, (base ?? 0) * p.deferral_spike_factor);
      if (hr >= line) {
        const top = topReason(prov.reasons ?? []);
        const serious = top && ["block_reputation", "auth_failure"].includes(top.class);
        triggers.push({
          id: "deferral_spike", provider: name, verdict: serious ? "needs_operator" : "watching",
          value: hr, baseline: base, line,
          line_text: `${name}: deferrals ${pct(hr)} last hour vs ${pct(base)} baseline (line ${pct(line)}, n=${ha})${top ? `; top reason ${top.class}` : ""}`,
          example: top?.line ?? null,
        });
      }
    }

    // Feedback-loop complaints (not Gmail: Gmail reports through Postmaster).
    if (!isGmail(name) && d.complained !== undefined && d.accepted) {
      const cr = rate(d.complained, d.accepted);
      if (cr >= p.fbl_complaint_rate_line) {
        triggers.push({ id: "fbl_complaint_rate", provider: name, verdict: "needs_operator", value: cr, line: p.fbl_complaint_rate_line,
          line_text: `${name}: feedback-loop complaints ${pct(cr)} of accepted in 24 h, ${d.complained} complaints (line ${pct(p.fbl_complaint_rate_line)})` });
      }
    }

    // New reasons: anything whose signature is not already known.
    for (const r of prov.reasons ?? []) {
      const c = classifyReply(r.line);
      if (c.class === "accepted") continue;
      const sig = c.signature.toLowerCase();
      if (known.some((k) => sig.startsWith(k))) continue;
      const newClass = !knownClasses.has(c.class);
      const serious = ["block_reputation", "auth_failure", "policy_content"].includes(c.class);
      let id, verdict;
      if (c.hardness === "hard") {
        id = "new_5xx";
        verdict = serious || c.class === "unknown" ? "needs_operator" : "watching";
      } else if (newClass) {
        id = "new_reason_class";
        verdict = serious ? "needs_operator" : "watching";
      } else {
        id = "new_reason";
        verdict = "benign";
      }
      triggers.push({
        id, provider: name, verdict, class: c.class, hardness: c.hardness, code: c.enhanced ?? c.basic, confidence: c.confidence,
        count: r.count ?? 1, signature: c.signature, example: r.line,
        line_text: `${name}: new ${c.hardness === "hard" ? "5xx " : ""}${c.class} ${c.enhanced ?? c.basic ?? ""} x${r.count ?? 1}: ${c.normalized.slice(0, 90)}`,
      });
    }
  }

  // Hard-bounce rate per send.
  for (const s of input.sends ?? []) {
    const br = rate(s.hard_bounced ?? 0, s.attempted ?? 0);
    if ((s.attempted ?? 0) < p.send_min_attempted) continue;
    if (br >= p.hard_bounce_rate_line) {
      triggers.push({ id: "hard_bounce_rate", send: s.id, verdict: "needs_operator", value: br, line: p.hard_bounce_rate_line,
        line_text: `send ${s.id}: hard bounces ${pct(br)} of ${s.attempted} attempted (line ${pct(p.hard_bounce_rate_line)})` });
    }
  }

  // Placement proxy: Provider Response Index over 24 h, clicks per accepted.
  const overall = rate(totalClicked, totalAccepted);
  for (const [name, prov] of Object.entries(providers)) {
    const d = prov.last_24h ?? {};
    if (!d.accepted || d.clicked_unique === undefined || !overall) continue;
    if (d.accepted < p.pri_min_accepted) {
      placement.pri[name] = { pri: null, why: `under ${p.pri_min_accepted} accepted` };
      continue;
    }
    const pri = rate(d.clicked_unique, d.accepted) / overall;
    placement.pri[name] = { pri: Number(pri.toFixed(3)), baseline_median: prov.pri_median ?? null };
    if (prov.pri_median) {
      if (pri < prov.pri_median * p.pri_drop_ratio) {
        triggers.push({ id: "pri_drop", provider: name, verdict: "watching", value: pri, baseline: prov.pri_median,
          line_text: `${name}: response index ${pri.toFixed(2)} vs own median ${prov.pri_median} (line ${(prov.pri_median * p.pri_drop_ratio).toFixed(2)})` });
      }
    } else {
      unknowns.push({ source: `pri:${name}`, why: "no own-median baseline; the index alone says nothing" });
    }
  }

  // Gmail placement signals come only from Postmaster.
  const sendsToGmail = Object.keys(providers).some(isGmail);
  const pm = input.postmaster?.gmail ?? null;
  if (!pm) {
    if (sendsToGmail || Object.keys(providers).length === 0) {
      unknowns.push({ source: "postmaster:gmail", why: "no Postmaster data; Gmail complaint rate is unread" });
    }
  } else {
    placement.postmaster = pm;
    const age = input.generated_at && pm.date ? (Date.parse(input.generated_at) - Date.parse(pm.date)) / 864e5 : null;
    if (age === null || Number.isNaN(age) || age > p.postmaster_max_age_days) {
      unknowns.push({ source: "postmaster:gmail", why: `Postmaster data dated ${pm.date ?? "unknown"}, older than ${p.postmaster_max_age_days} days or undated` });
    }
    if (typeof pm.spam_rate === "number" && pm.spam_rate >= p.gmail_spam_rate_line) {
      const over = pm.spam_rate >= p.gmail_spam_rate_ceiling;
      triggers.push({ id: "gmail_spam_rate", provider: "gmail", verdict: "needs_operator", value: pm.spam_rate, line: p.gmail_spam_rate_line,
        line_text: `gmail: Postmaster spam rate ${pct(pm.spam_rate)} on ${pm.date} ${over ? `at or over the ${pct(p.gmail_spam_rate_ceiling)} ceiling` : `over the ${pct(p.gmail_spam_rate_line)} line`}` });
    } else if (typeof pm.spam_rate !== "number") {
      unknowns.push({ source: "postmaster:gmail", why: "Postmaster row has no spam rate (low volume days return none)" });
    }
    const bad = ["SPAM_RATE_HIGH", "USER_FEEDBACK_NEGATIVE", "SENDER_NOT_COMPLIANT", "SMTP_ERRORS_HIGH"];
    if (pm.deliverability_reason && bad.includes(pm.deliverability_reason)) {
      triggers.push({ id: "postmaster_verdict", provider: "gmail", verdict: "needs_operator", value: pm.deliverability_reason,
        line_text: `gmail: Postmaster deliverability verdict ${pm.deliverability_reason}` });
    }
    for (const req of pm.needs_work ?? []) {
      triggers.push({ id: "postmaster_compliance", provider: "gmail", verdict: "watching", value: req,
        line_text: `gmail: Postmaster compliance ${req} is NEEDS_WORK` });
    }
  }

  const worst = triggers.reduce((m, t) => Math.max(m, RANK[t.verdict]), 0);
  let status = "green";
  if (worst === 2) status = "needs_operator";
  else if (worst === 1) status = "watching";
  else if (unknowns.length) status = "unknown";

  const report = [
    ...triggers.map((t) => `[${t.verdict}] ${t.line_text}`),
    ...unknowns.map((u) => `[unknown] ${u.source}: ${u.why}`),
  ];
  const crossCheck = triggers.find((t) => t.example) ?? null;
  return {
    status, blind_spots: unknowns.length, params: p, acceptance, placement, triggers, unknowns, report,
    cross_check: crossCheck ? { trigger: crossCheck.id, provider: crossCheck.provider, example: crossCheck.example } : null,
    exit: worst === 2 ? 2 : status === "green" ? 0 : 1,
  };
}

function topReason(reasons) {
  let best = null;
  for (const r of reasons) {
    const c = classifyReply(r.line);
    if (c.class === "accepted") continue;
    if (!best || (r.count ?? 1) > best.count) best = { ...c, line: r.line, count: r.count ?? 1 };
  }
  return best;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  let input;
  try {
    input = JSON.parse(file && file !== "-" ? readFileSync(file, "utf8") : readFileSync(0, "utf8"));
  } catch (e) {
    console.log(JSON.stringify({ error: `cannot read input JSON: ${e.message}`, next: "see references/triggers.md for the input shape" }));
    process.exit(2);
  }
  const out = evaluate(input);
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.exit);
}
