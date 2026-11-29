#!/usr/bin/env node
// Normalize suppression exports from old ESPs into one deduplicated list for PostShiba.
//
// Harm guarded: mailing someone who unsubscribed, complained or hard-bounced at the old
// provider. So the script refuses (exit 2, nothing on stdout) any file or row it cannot
// classify, and any export that looks like a subscriber list, rather than letting a
// partial list reach an import.
//
// Usage:
//   node normalize-suppressions.mjs [--format records|postshiba] [--tenant-id ID] <file>...
//   A file may be prefixed with its export type: resend-suppressions:path/to/file.json
//
// stdout: JSONL. `records` (default) prints one normalized record per address.
//         `postshiba` prints one request body per line for
//         POST /api/v1/teams/:team_id/suppressions/import, grouped by reason, 10,000 per body.
// stderr: one JSON summary with findings.
// Exit:   0 clean, 1 warnings, 2 failures (stdout left empty).
import { readFileSync } from "node:fs";
import { basename } from "node:path";

// PostShiba's import reasons (https://www.postshiba.com/docs/api-reference/suppressions.md, read 2026-11-29).
// Rank: which reason wins when one address appears in several exports. Ordered by the harm of
// wrongly lifting the suppression later: a complaint or a withdrawn consent outranks a bounce.
export const REASON_RANK = { spamreport: 4, unsubscribe: 3, bounce: 2, manual: 1 };
export const IMPORT_BATCH_MAX = 10_000;

export const EXPORT_TYPES = [
  "resend-suppressions",
  "resend-contacts",
  "ses-suppressed-destinations",
  "postmark-suppressions-dump",
  "loops-contacts-csv",
  "loops-suppression-check",
  "suppression-csv",
];

const ADDR_KEYS = ["email", "email address", "address", "recipient"];
const EMAIL_RE = /^[^\s@<>(),;:"]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export function normalizeAddress(raw) {
  if (typeof raw !== "string") return null;
  const a = raw.trim().toLowerCase();
  return EMAIL_RE.test(a) ? a : null;
}

// Accepts ISO 8601, Resend's "2026-10-06 23:47:56.678+00", or epoch seconds/milliseconds.
export function normalizeTime(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  let d;
  if (typeof raw === "number") d = new Date(raw < 1e12 ? raw * 1000 : raw);
  else {
    let s = String(raw).trim();
    if (/^\d+(\.\d+)?$/.test(s)) return normalizeTime(Number(s));
    s = s.replace(/^(\d{4}-\d{2}-\d{2}) /, (_, date) => `${date}T`).replace(/([+-]\d{2})$/, (_, off) => `${off}:00`);
    d = new Date(s);
  }
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

// Free-text reason vocabulary for generic CSV exports. Soft bounces are not suppressions.
const CSV_REASONS = new Map([
  ...["spamreport", "spam report", "spam reports", "spam", "complaint", "complaints", "spamcomplaint", "spam complaint", "marked as spam", "abuse"].map((k) => [k, "spamreport"]),
  ...["unsubscribe", "unsubscribed", "unsubscribes", "global unsubscribe", "global unsubscribes", "opt-out", "opt out", "optout"].map((k) => [k, "unsubscribe"]),
  ...["bounce", "bounces", "bounced", "hard bounce", "hard_bounce", "hardbounce", "hard bounces", "invalid", "invalid email", "invalid emails"].map((k) => [k, "bounce"]),
  ...["manual", "manualsuppression", "manual suppression", "suppressed", "blocked", "block"].map((k) => [k, "manual"]),
]);
const SOFT = new Set(["soft bounce", "soft_bounce", "softbounce", "deferred", "transient"]);

// Minimal RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF.
export function parseCsv(text) {
  const rows = [];
  let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') q = false;
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== "")) rows.push(row);
  return rows;
}

function csvObjects(text) {
  const [head, ...body] = parseCsv(text.replace(/^\uFEFF/, ""));
  const keys = (head ?? []).map((h) => h.trim().toLowerCase());
  return { keys, rows: body.map((r) => Object.fromEntries(keys.map((k, i) => [k, (r[i] ?? "").trim()]))) };
}

function parseJsonOrLines(text) {
  const t = text.trim();
  try { const j = JSON.parse(t); return Array.isArray(j) ? j : [j]; }
  catch { return t.split("\n").filter(Boolean).map((l) => JSON.parse(l)); }
}

// Guess a file's format from its shape. Returns a format name, or null when unknown or ambiguous.
export function detectFormat(text) {
  const t = text.trim().replace(/^\uFEFF/, "");
  if (t.startsWith("{") || t.startsWith("[")) {
    let j;
    try { j = JSON.parse(t); } catch {
      try {
        const objs = t.split("\n").filter(Boolean).map((l) => JSON.parse(l));
        if (objs.length && objs.every((o) => o && typeof o === "object" && "isSuppressed" in o)) return "loops-suppression-check";
      } catch { /* not JSON Lines either */ }
      return null;
    }
    if (Array.isArray(j?.SuppressedDestinationSummaries)) return "ses-suppressed-destinations";
    if (Array.isArray(j?.Suppressions)) return "postmark-suppressions-dump";
    if (j && !Array.isArray(j) && "isSuppressed" in j) return "loops-suppression-check";
    if (Array.isArray(j) && j.length && j.every((o) => o && "isSuppressed" in o)) return "loops-suppression-check";
    const data = Array.isArray(j?.data) ? j.data : null;
    if (data && data.length) {
      const hasOrigin = data.every((r) => "origin" in r);
      const hasUnsub = data.every((r) => "unsubscribed" in r);
      if (hasOrigin && !hasUnsub) return "resend-suppressions";
      if (hasUnsub && !hasOrigin) return "resend-contacts";
    }
    return null;
  }
  const { keys } = csvObjects(t.split(/\r?\n/, 1)[0]);
  if (!keys.some((k) => ADDR_KEYS.includes(k))) return null;
  if (keys.includes("reason")) return "suppression-csv";
  if (keys.includes("subscribed")) return "loops-contacts-csv";
  return null; // An address column alone is a subscriber export, not a suppression export.
}

const finding = (severity, code, detail) => ({ severity, code, ...detail });

// Parse one export into rows: { address, reason, at, provenance }. Rows it cannot use become
// findings. Pure: takes the text, the format and a label for provenance.
export function parseExport(text, format, label) {
  const rows = [], findings = [];
  const push = (rawAddr, reason, at, raw, n) => {
    const address = normalizeAddress(rawAddr);
    if (!address) { findings.push(finding("error", "invalid_address", { file: label, row: n })); return; }
    rows.push({ address, reason, at: normalizeTime(at), provenance: { export: format, file: label, row: n, ...raw } });
  };
  const unknown = (n, raw) => findings.push(finding("error", "unclassifiable_row", { file: label, row: n, raw }));

  switch (format) {
    case "resend-suppressions": {
      // https://resend.com/docs/api-reference/suppressions/list-suppressions.md
      const map = { bounce: "bounce", complaint: "spamreport", manual: "manual" };
      JSON.parse(text).data.forEach((r, i) => {
        const reason = map[r.origin];
        if (!reason) return unknown(i + 1, { origin: r.origin ?? null });
        push(r.email, reason, r.created_at, { raw_reason: r.origin, source_id: r.source_id ?? null }, i + 1);
      });
      break;
    }
    case "resend-contacts": {
      // https://resend.com/docs/api-reference/contacts/list-contacts.md : only `unsubscribed: true` is a suppression.
      JSON.parse(text).data.forEach((r, i) => {
        if (r.unsubscribed === true) push(r.email, "unsubscribe", null, { raw_reason: "unsubscribed=true", contact_created_at: r.created_at ?? null }, i + 1);
        else if (r.unsubscribed !== false) unknown(i + 1, { unsubscribed: r.unsubscribed ?? null });
      });
      break;
    }
    case "ses-suppressed-destinations": {
      // https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SuppressedDestinationSummary.html
      const map = { BOUNCE: "bounce", COMPLAINT: "spamreport" };
      JSON.parse(text).SuppressedDestinationSummaries.forEach((r, i) => {
        const reason = map[r.Reason];
        if (!reason) return unknown(i + 1, { Reason: r.Reason ?? null });
        push(r.EmailAddress, reason, r.LastUpdateTime, { raw_reason: r.Reason, time_is: "LastUpdateTime" }, i + 1);
      });
      break;
    }
    case "postmark-suppressions-dump": {
      // https://postmarkapp.com/developer/api/suppressions-api : ManualSuppression from Origin
      // Recipient is an unsubscribe link; from Customer or Admin it is a manual add.
      JSON.parse(text).Suppressions.forEach((r, i) => {
        let reason = null;
        if (r.SuppressionReason === "HardBounce") reason = "bounce";
        else if (r.SuppressionReason === "SpamComplaint") reason = "spamreport";
        else if (r.SuppressionReason === "ManualSuppression") reason = r.Origin === "Recipient" ? "unsubscribe" : ["Customer", "Admin"].includes(r.Origin) ? "manual" : null;
        if (!reason) return unknown(i + 1, { SuppressionReason: r.SuppressionReason ?? null, Origin: r.Origin ?? null });
        push(r.EmailAddress, reason, r.CreatedAt, { raw_reason: r.SuppressionReason, origin: r.Origin }, i + 1);
      });
      break;
    }
    case "loops-contacts-csv": {
      // https://loops.so/docs/contacts/properties : Subscribed=false means unsubscribed from
      // campaigns and workflows. Subscribed=true rows are contacts, not suppressions.
      const { keys, rows: objs } = csvObjects(text);
      if (!keys.includes("subscribed")) { findings.push(finding("error", "subscriber_export", { file: label })); break; }
      const addrKey = ADDR_KEYS.find((k) => keys.includes(k));
      objs.forEach((r, i) => {
        const v = String(r.subscribed).toLowerCase();
        if (v === "false") push(r[addrKey], "unsubscribe", null, { raw_reason: "Subscribed=false" }, i + 2);
        else if (v !== "true") unknown(i + 2, { subscribed: r.subscribed });
      });
      break;
    }
    case "loops-suppression-check": {
      // https://loops.so/docs/api-reference/check-contact-suppression : the response says
      // whether a contact is suppressed, not why, so `true` becomes `manual`.
      parseJsonOrLines(text).forEach((r, i) => {
        if (r.isSuppressed === true) push(r.contact?.email, "manual", null, { raw_reason: "isSuppressed=true (reason not exposed)" }, i + 1);
        else if (r.isSuppressed !== false) unknown(i + 1, { isSuppressed: r.isSuppressed ?? null });
      });
      break;
    }
    case "suppression-csv": {
      const { keys, rows: objs } = csvObjects(text);
      if (!keys.includes("reason")) { findings.push(finding("error", "subscriber_export", { file: label })); break; }
      const addrKey = ADDR_KEYS.find((k) => keys.includes(k));
      const timeKey = ["created_at", "first_seen", "date", "timestamp", "created"].find((k) => keys.includes(k));
      objs.forEach((r, i) => {
        const rr = r.reason.toLowerCase().replace(/\s+/g, " ").trim();
        if (SOFT.has(rr)) { findings.push(finding("warning", "soft_bounce_skipped", { file: label, row: i + 2 })); return; }
        const reason = CSV_REASONS.get(rr);
        if (!reason) return unknown(i + 2, { reason: r.reason });
        push(r[addrKey], reason, timeKey ? r[timeKey] : null, { raw_reason: r.reason }, i + 2);
      });
      break;
    }
    default:
      findings.push(finding("error", "unknown_format", { file: label, format }));
  }
  return { rows, findings };
}

// Merge rows from every export: one record per address, strongest reason wins, the earliest
// time is first_seen, and every contributing row stays in provenance.
export function mergeRows(rows) {
  const byAddr = new Map();
  for (const r of rows) {
    const cur = byAddr.get(r.address);
    if (!cur) { byAddr.set(r.address, { address: r.address, reason: r.reason, source: r.provenance.export, first_seen: r.at, provenance: [r.provenance] }); continue; }
    cur.provenance.push(r.provenance);
    if (REASON_RANK[r.reason] > REASON_RANK[cur.reason]) { cur.reason = r.reason; cur.source = r.provenance.export; }
    if (r.at && (!cur.first_seen || r.at < cur.first_seen)) cur.first_seen = r.at;
  }
  return [...byAddr.values()].sort((a, b) => a.address.localeCompare(b.address));
}

// Merged records as PostShiba import bodies: one reason per body, at most 10,000 emails each.
export function toPostshibaImport(records, tenantId) {
  const bodies = [];
  for (const reason of Object.keys(REASON_RANK)) {
    const emails = records.filter((r) => r.reason === reason).map((r) => r.address);
    for (let i = 0; i < emails.length; i += IMPORT_BATCH_MAX) {
      const body = { emails: emails.slice(i, i + IMPORT_BATCH_MAX), reason };
      if (tenantId) body.tenant_id = tenantId;
      bodies.push(body);
    }
  }
  return bodies;
}

// The whole pipeline over inputs already read: [{ label, text, format? }].
export function normalize(inputs) {
  const findings = [], rows = [];
  for (const inp of inputs) {
    const format = inp.format ?? detectFormat(inp.text);
    if (!format) { findings.push(finding("error", "unknown_format", { file: inp.label, hint: `prefix the file with its export type, one of: ${EXPORT_TYPES.join(", ")}` })); continue; }
    if (!EXPORT_TYPES.includes(format)) { findings.push(finding("error", "unknown_format", { file: inp.label, format })); continue; }
    let res;
    try { res = parseExport(inp.text, format, inp.label); }
    catch (e) { findings.push(finding("error", "unparseable", { file: inp.label, format, message: e.message })); continue; }
    rows.push(...res.rows);
    findings.push(...res.findings);
  }
  const records = mergeRows(rows);
  if (records.length && !records.some((r) => r.reason === "unsubscribe")) {
    findings.push(finding("warning", "no_unsubscribe_source", { detail: "No input carried unsubscribes. SES and suppression-only exports omit them; add the contact export or your own opt-out store." }));
  }
  const plus = records.filter((r) => /\+[^@]*@/.test(r.address)).length;
  if (plus) findings.push(finding("warning", "plus_addresses", { count: plus, detail: "PostShiba matching strips plus tags, so each of these also suppresses its base mailbox." }));
  const by_reason = Object.fromEntries(Object.keys(REASON_RANK).map((k) => [k, records.filter((r) => r.reason === k).length]));
  const exit = findings.some((f) => f.severity === "error") ? 2 : findings.length ? 1 : 0;
  return { records, findings, summary: { inputs: inputs.length, rows: rows.length, addresses: records.length, merged_duplicates: rows.length - records.length, by_reason }, exit };
}

export function parseArgs(argv) {
  const opts = { format: "records", tenantId: null, files: [], help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--format") opts.format = argv[++i];
    else if (a === "--tenant-id") opts.tenantId = argv[++i];
    else if (a === "--help" || a === "-h") opts.help = true;
    else opts.files.push(a);
  }
  return opts;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help || !opts.files.length || !["records", "postshiba"].includes(opts.format)) {
    console.error("usage: normalize-suppressions.mjs [--format records|postshiba] [--tenant-id ID] [export-type:]<file>...");
    console.error(`export types: ${EXPORT_TYPES.join(", ")}`);
    process.exit(opts.help ? 0 : 2);
  }
  const inputs = opts.files.map((f) => {
    const m = f.match(/^([a-z-]+):(.+)$/);
    const forced = m && EXPORT_TYPES.includes(m[1]);
    const path = forced ? m[2] : f;
    return { label: basename(path), text: readFileSync(path, "utf8"), format: forced ? m[1] : undefined };
  });
  const res = normalize(inputs);
  if (res.exit < 2) {
    const out = opts.format === "postshiba" ? toPostshibaImport(res.records, opts.tenantId) : res.records;
    for (const line of out) process.stdout.write(JSON.stringify(line) + "\n");
  }
  console.error(JSON.stringify({ ok: res.exit < 2, ...res.summary, findings: res.findings }, null, 2));
  process.exit(res.exit);
}
