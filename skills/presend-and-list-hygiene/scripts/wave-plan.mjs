#!/usr/bin/env node
// Wave plan for one send. Offline: reads a segment summary JSON (counts by engagement
// bucket, exclusions applied, recent history), prints waves with a hold point between
// each, exits 0 (clean), 1 (review) or 2 (fail).
// Harm guarded: a cold or unconsented cohort, or a volume spike after silence, goes out
// in one burst and drags the whole domain's reputation down with it.
import { readFileSync } from "node:fs";

export const DEFAULTS = Object.freeze({
  engagementWindowDays: 90, // 30, 60 or 90; cohorts past it are held
  holdHours: 2, // pack policy: long enough for deferrals and complaints to surface
  silenceDays: 14, // pack policy: a gap this long resets the ramp ("burst and silence")
  rampMultiple: 2, // email-marketing-bible: never more than double between sends
  maxWaveSize: Infinity,
});

export const TIERS = [
  { key: "new_0_30d", order: 0, minWindow: 0, label: "confirmed signups in the last 30 days" },
  { key: "engaged_30d", order: 0, minWindow: 30, label: "clicked in the last 30 days" },
  { key: "engaged_31_60d", order: 1, minWindow: 60, label: "last click 31 to 60 days ago" },
  { key: "engaged_61_90d", order: 2, minWindow: 90, label: "last click 61 to 90 days ago" },
];
export const HELD = {
  engaged_91_180d: "Past the engagement window: re-engagement send only, never a broadcast.",
  engaged_over_180d: "Sunset: no click in over 180 days. Suppress for marketing; do not mail.",
  unconfirmed: "No confirmed opt-in on record. Hold until double opt-in completes.",
};
export const REQUIRED_EXCLUSIONS = ["buyers", "refunds", "suppressions", "unsubscribes"];
const SAFE_SOURCES = ["esp-suppression-api", "full-suppression-export"];
export const PAUSE_CHECK = "Read the pause triggers in skills/deliverability-telemetry/references/triggers.md against this wave's results. Any trigger hit: stop, do not start the next wave.";

const isCount = (n) => Number.isInteger(n) && n >= 0;

export function planWaves(input) {
  const findings = [];
  const add = (severity, id, message, evidence) => findings.push({ id, severity, message, ...(evidence === undefined ? {} : { evidence }) });
  const o = { ...DEFAULTS, ...(input?.options ?? {}) };
  const buckets = input?.buckets ?? {};
  const excl = input?.exclusions ?? {};

  if (!input || typeof input !== "object" || !input.buckets) add("fail", "input-error", "Input needs a buckets object of counts by engagement bucket.");
  if (![30, 60, 90].includes(o.engagementWindowDays)) add("fail", "bad-window", "engagementWindowDays must be 30, 60 or 90.", o.engagementWindowDays);

  for (const k of REQUIRED_EXCLUSIONS) {
    if (!(k in excl)) add("fail", "exclusion-missing", `Exclusion "${k}" is not recorded. Apply it and report the count removed (0 is a valid count).`, k);
    else if (!isCount(excl[k])) add("fail", "bad-count", `Exclusion "${k}" is not a non-negative integer.`, excl[k]);
  }
  if (input?.suppressionSource === "subscriber-export") add("fail", "suppression-from-subscriber-export", "Suppressions came from a subscriber export, which drops unsubscribes, bounces and complaints. Rebuild them from the ESP's suppression API or a full suppression export.");
  else if (!SAFE_SOURCES.includes(input?.suppressionSource)) add("fail", "suppression-source-unknown", `suppressionSource must be one of ${SAFE_SOURCES.join(", ")}.`, input?.suppressionSource ?? null);

  if (input?.signal === "opens") add("warn", "engagement-by-opens", "Buckets are built on opens. Apple MPP pre-fetches images, so opens overstate engagement; rebuild on clicks if you can.");
  else if (input?.signal !== "clicks") add("warn", "engagement-signal-unknown", "Say whether buckets are built on clicks or opens.");

  const known = new Set([...TIERS.map((t) => t.key), ...Object.keys(HELD)]);
  for (const [k, v] of Object.entries(buckets)) {
    if (!isCount(v)) add("fail", "bad-count", `Bucket "${k}" is not a non-negative integer.`, v);
    if (!known.has(k)) add("warn", "unknown-bucket", `Bucket "${k}" has no rule; it is held until someone places it.`, k);
  }

  const held = [];
  for (const [k, v] of Object.entries(buckets)) {
    if (!isCount(v) || v === 0) continue;
    if (HELD[k]) held.push({ bucket: k, count: v, reason: HELD[k] });
    else if (!known.has(k)) held.push({ bucket: k, count: v, reason: "Unknown bucket." });
  }
  const tiers = [];
  for (const t of TIERS) {
    const v = buckets[t.key];
    if (!isCount(v) || v === 0) continue;
    if (t.minWindow > o.engagementWindowDays) held.push({ bucket: t.key, count: v, reason: `Outside the ${o.engagementWindowDays}-day engagement window.` });
    else tiers.push({ ...t, count: v });
  }

  // Ramp: wave 1 is capped by recent history; each later wave may grow by rampMultiple.
  const h = input?.history ?? {};
  let cap = Infinity;
  if (isCount(h.lastSendVolume) && h.lastSendVolume > 0) {
    const silent = isCount(h.daysSinceLastSend) && h.daysSinceLastSend >= o.silenceDays;
    cap = silent ? h.lastSendVolume : h.lastSendVolume * o.rampMultiple;
    if (silent) add("warn", "cadence-reset", `${h.daysSinceLastSend} days since the last send (silence threshold ${o.silenceDays}). Wave 1 is capped at the last send's volume and grows from there.`, h.daysSinceLastSend);
  } else add("warn", "history-unknown", "No lastSendVolume, so wave sizes are not ramp-capped. Give the last send's volume and days since it.");
  cap = Math.min(cap, o.maxWaveSize);

  // Group tiers by order (new signups and 30-day clickers share the first group).
  const groups = [];
  for (const t of tiers) {
    const g = groups.find((x) => x.order === t.order);
    if (g) { g.count += t.count; g.buckets.push(t.key); } else groups.push({ order: t.order, count: t.count, buckets: [t.key] });
  }
  groups.sort((a, b) => a.order - b.order);

  const waves = [];
  for (const g of groups) {
    let left = g.count;
    while (left > 0) {
      const size = Math.min(left, cap);
      waves.push({ wave: waves.length + 1, buckets: g.buckets, count: size, cap: Number.isFinite(cap) ? cap : null });
      left -= size;
      // Grow from what actually went out, not from the old cap.
      if (Number.isFinite(cap)) cap = Math.min(size * o.rampMultiple, o.maxWaveSize);
    }
  }
  waves.forEach((w, i) => { w.holdAfter = i < waves.length - 1 ? { hours: o.holdHours, check: PAUSE_CHECK } : null; });
  if (!waves.length && !findings.some((f) => f.severity === "fail")) add("warn", "nothing-to-send", "No cohort is inside the engagement window.");

  const sendable = waves.reduce((s, w) => s + w.count, 0);
  const excluded = REQUIRED_EXCLUSIONS.reduce((s, k) => s + (isCount(excl[k]) ? excl[k] : 0), 0);
  const rank = { info: 0, warn: 1, fail: 2 };
  const worst = findings.reduce((m, f) => Math.max(m, rank[f.severity]), 0);
  return {
    tool: "wave-plan",
    segment: input?.segment ?? null,
    verdict: ["pass", "review", "fail"][worst],
    exitCode: worst,
    audience: { sendable, held: held.reduce((s, x) => s + x.count, 0), excluded },
    waves: worst === 2 ? [] : waves,
    held,
    exclusions: excl,
    findings,
  };
}

export function runCli(argv, readInput = (p) => readFileSync(p === "-" ? 0 : p, "utf8")) {
  const fail = (message) => ({ tool: "wave-plan", verdict: "fail", exitCode: 2, waves: [], findings: [{ id: "input-error", severity: "fail", message }] });
  if (argv.includes("--live")) return fail("wave-plan has no live mode. Export the segment counts and pass them as JSON.");
  const files = argv.filter((a) => !a.startsWith("--"));
  if (files.length !== 1) return fail("Usage: wave-plan.mjs <segment-summary.json|->");
  let input;
  try { input = JSON.parse(readInput(files[0])); } catch (e) { return fail(`Cannot read segment summary: ${e.code ?? e.message}`); }
  return planWaves(input);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = runCli(process.argv.slice(2));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.exitCode);
}
