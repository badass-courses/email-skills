#!/usr/bin/env node
// Audit a sending domain's email authentication from DNS answers.
// Offline by default: input is a JSON map of DNS name -> TXT/CNAME/MX answers.
// `--live <domain>` resolves with node:dns and is the only network path.
// Exit 0 = no findings above info, 1 = warnings, 2 = failures or bad usage.
import { readFileSync } from "node:fs";
import { createPublicKey } from "node:crypto";
import { isIPv4, isIPv6 } from "node:net";

export const SEVERITY_ORDER = { fail: 0, warn: 1, info: 2 };
const SPF_LOOKUP_LIMIT = 10; // RFC 7208 § 4.6.4
const SPF_VOID_LIMIT = 2; // RFC 7208 § 4.6.4 (RECOMMENDED default)
const MTA_STS_MAX_AGE = 31557600; // RFC 8461 § 3.2

// Rank inside a severity: lower sorts first. Codes not listed sort last.
const RANK = [
  "dmarc-multiple", "dmarc-missing", "dmarc-invalid", "spf-multiple", "spf-syntax", "spf-too-many-lookups",
  "spf-void-lookups", "spf-include-missing", "spf-loop", "spf-pass-all", "spf-missing", "dkim-key-short",
  "dkim-key-invalid", "dkim-multiple", "dkim-sha1-only", "cname-at-apex", "dmarc-p-missing", "spf-unaligned",
  "dmarc-p-none", "dmarc-no-rua", "dmarc-rua-unauthorized", "dmarc-sp-weaker", "dmarc-obsolete-tag",
  "dkim-key-1024", "dkim-testing", "dkim-selector-missing", "dkim-revoked", "separation-shared-domain",
  "tracking-on-root", "tracking-on-transactional", "spf-lookups-unknown", "spf-lookups-near-limit",
  "postmaster-unverified",
];
const rankOf = (code) => { const i = RANK.indexOf(code); return i === -1 ? RANK.length : i; };

export const norm = (name) => String(name || "").trim().toLowerCase().replace(/\.$/, "");

// ---------- resolvers ----------

// Map semantics: name missing = not captured ("unknown"); null = NXDOMAIN;
// {} = the name exists with no records (NODATA for every type); a type key set
// to [] = NODATA for that type; a type key left out = not captured, except
// CNAME, which cannot sit beside other data. TXT answers are strings or arrays
// of character-strings. A CNAME at a name is followed for other types.
export function makeMapResolver(records = {}) {
  const map = new Map(Object.entries(records).map(([k, v]) => [norm(k), v]));
  const lookup = async (name, type, hops = 0) => {
    const n = norm(name);
    if (!map.has(n)) return { status: "unknown", answers: [] };
    const entry = map.get(n);
    if (entry === null) return { status: "nxdomain", answers: [] };
    const cname = entry.CNAME ?? entry.cname;
    if (type === "CNAME") return cname ? { status: "ok", answers: [norm(cname)] } : { status: "nodata", answers: [] };
    const raw = entry[type] ?? entry[type.toLowerCase()];
    if (raw === undefined && cname && hops < 8) {
      const r = await lookup(cname, type, hops + 1);
      return { ...r, via: [norm(cname), ...(r.via || [])] };
    }
    if (raw === undefined && Object.keys(entry).length) return { status: "unknown", answers: [] };
    const list = raw === undefined ? [] : Array.isArray(raw) ? raw : [raw];
    if (!list.length) return { status: "nodata", answers: [] };
    return { status: "ok", answers: list.map((a) => shapeAnswer(type, a)) };
  };
  return lookup;
}

function shapeAnswer(type, a) {
  if (type === "TXT") {
    const strings = Array.isArray(a) ? a.map(String) : [String(a)];
    return { text: strings.join(""), strings };
  }
  if (type === "MX") {
    if (typeof a === "object") return { priority: Number(a.priority), exchange: norm(a.exchange) };
    const [p, x] = String(a).trim().split(/\s+/);
    return { priority: Number(p), exchange: norm(x ?? "") };
  }
  return typeof a === "string" ? norm(a) : a;
}

// Live resolver. Only reached through the CLI's --live flag.
export async function makeLiveResolver() {
  const { Resolver } = await import("node:dns/promises");
  const r = new Resolver({ timeout: 5000, tries: 2 });
  const call = { TXT: (n) => r.resolveTxt(n), MX: (n) => r.resolveMx(n), CNAME: (n) => r.resolveCname(n), A: (n) => r.resolve4(n), AAAA: (n) => r.resolve6(n) };
  return async (name, type) => {
    try {
      const out = await call[type](norm(name));
      return { status: "ok", answers: out.map((a) => shapeAnswer(type, a)) };
    } catch (e) {
      if (e.code === "ENOTFOUND") return { status: "nxdomain", answers: [] };
      if (e.code === "ENODATA") return { status: "nodata", answers: [] };
      return { status: "error", answers: [], error: e.code || String(e) };
    }
  };
}

export async function fetchMtaStsPolicy(domain) {
  const url = `https://mta-sts.${norm(domain)}/.well-known/mta-sts.txt`;
  // RFC 8461 § 3.3: redirects MUST NOT be followed.
  const res = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
  if (res.status !== 200) throw new Error(`HTTP ${res.status} from ${url}`);
  return await res.text();
}

// ---------- small parsers ----------

export function parseTags(text) {
  const tags = [];
  for (const part of String(text).split(";")) {
    const s = part.trim();
    if (!s) continue;
    const eq = s.indexOf("=");
    if (eq === -1) { tags.push({ key: s, value: null }); continue; }
    tags.push({ key: s.slice(0, eq).trim(), value: s.slice(eq + 1).trim() });
  }
  return tags;
}
const tagMap = (tags) => Object.fromEntries(tags.map((t) => [t.key.toLowerCase(), t.value]));
const parentOf = (name) => name.split(".").slice(1).join(".");

// ---------- SPF (RFC 7208) ----------

const SPF_MECH = /^([+\-~?]?)(all|include|a|mx|ptr|ip4|ip6|exists)(?:([:/])(.*))?$/i;
const SPF_MOD = /^([a-z][a-z0-9_.-]*)=(.*)$/i;
const COUNTED = new Set(["include", "a", "mx", "ptr", "exists"]);

export function parseSpf(text) {
  const terms = String(text).trim().split(/\s+/).slice(1);
  const out = { mechanisms: [], modifiers: {}, errors: [], duplicates: [] };
  for (const term of terms) {
    const m = term.match(SPF_MECH);
    if (m) {
      const [, q, mech, sep, rest] = m;
      const mechanism = { qualifier: q || "+", type: mech.toLowerCase(), raw: term };
      if (sep === ":") {
        // ip6 values contain ":" themselves, so split the prefix length off the end only.
        const slash = rest.lastIndexOf("/");
        const isCidr = slash !== -1 && /^\d+$/.test(rest.slice(slash + 1));
        mechanism.target = isCidr ? rest.slice(0, slash) : rest;
        mechanism.cidr = isCidr ? rest.slice(slash + 1) : "";
      } else if (sep === "/") mechanism.cidr = rest;
      const err = validateMechanism(mechanism);
      if (err) out.errors.push(`${term}: ${err}`);
      out.mechanisms.push(mechanism);
      continue;
    }
    const mod = term.match(SPF_MOD);
    if (mod) {
      const key = mod[1].toLowerCase();
      if (key in out.modifiers && (key === "redirect" || key === "exp")) out.duplicates.push(key);
      out.modifiers[key] = mod[2];
      if ((key === "redirect" || key === "exp") && !mod[2]) out.errors.push(`${term}: ${key} needs a domain`);
      continue;
    }
    out.errors.push(`${term}: not a valid SPF term`);
  }
  return out;
}

function validateMechanism(m) {
  if (m.type === "all" && (m.target !== undefined || m.cidr)) return "all takes no value";
  if ((m.type === "include" || m.type === "exists") && !m.target) return `${m.type} needs a domain`;
  if (m.type === "ip4") {
    if (!m.target || !isIPv4(m.target)) return "not a valid IPv4 address";
    if (m.cidr && Number(m.cidr) > 32) return "IPv4 prefix must be 0-32";
  }
  if (m.type === "ip6") {
    if (!m.target || !isIPv6(m.target)) return "not a valid IPv6 address";
    if (m.cidr && Number(m.cidr) > 128) return "IPv6 prefix must be 0-128";
  }
  return null;
}

const spfRecords = (answers) => answers.filter((a) => /^v=spf1(\s|$)/i.test(a.text));

// Walk an SPF tree and count DNS-querying terms across includes and redirects.
export async function walkSpf(domain, lookup) {
  const st = { lookups: 0, voids: 0, unknown: [], macros: [], findings: [], tree: [], top: null };
  await walkOne(norm(domain), lookup, st, 0, [], "root");
  return st;
}

async function walkOne(name, lookup, st, depth, stack, how) {
  if (stack.includes(name)) {
    st.findings.push(f("fail", "spf-loop", name, `loop: ${[...stack, name].join(" -> ")}`, "Remove the include or redirect that points back up the chain (RFC 7208 § 5.2)."));
    return;
  }
  const r = await lookup(name, "TXT");
  if (r.status === "unknown" || r.status === "error") {
    if (depth > 0) st.unknown.push(name);
    else st.top = { status: r.status };
    return;
  }
  const recs = r.status === "ok" ? spfRecords(r.answers) : [];
  if (r.status !== "ok") st.voids++;
  if (depth === 0) st.top = { status: recs.length ? "ok" : r.status === "ok" ? "nodata" : r.status, count: recs.length };
  if (!recs.length) {
    if (depth > 0) st.findings.push(f("fail", "spf-include-missing", name, `${how} target has no SPF record (${r.status})`, `Remove ${how}:${name} or point it at the provider's published SPF name; an ${how} with no record is a permerror (RFC 7208 § 5.2, § 6.1).`));
    return;
  }
  if (recs.length > 1) {
    st.findings.push(f("fail", "spf-multiple", name, recs.map((x) => x.text), "Merge into one v=spf1 record. Two records make every check a permerror (RFC 7208 § 4.5)."));
    return;
  }
  const rec = recs[0];
  checkSpfSize(name, r.answers, rec, st);
  const p = parseSpf(rec.text);
  st.tree.push({ name, depth, record: rec.text });
  for (const e of p.errors) st.findings.push(f("fail", "spf-syntax", name, e, "Fix the term; any syntax error makes the whole record a permerror (RFC 7208 § 4.6)."));
  for (const d of p.duplicates) st.findings.push(f("fail", "spf-syntax", name, `duplicate ${d}= modifier`, `Keep one ${d}= (RFC 7208 § 6).`));
  const all = p.mechanisms.find((m) => m.type === "all");
  if (depth === 0) { st.top.all = all ? all.qualifier : null; st.top.redirect = p.modifiers.redirect || null; }
  for (const m of p.mechanisms) {
    if (!COUNTED.has(m.type)) continue;
    st.lookups++;
    if (m.type === "ptr") st.findings.push(f("warn", "spf-ptr", name, m.raw, "Replace ptr with ip4/ip6, a or mx. ptr is slow and unreliable and SHOULD NOT be published (RFC 7208 § 5.5)."));
    const target = m.target ? norm(m.target) : name;
    if (target.includes("%")) { st.macros.push(`${name}: ${m.raw}`); continue; }
    if (m.type === "include") await walkOne(target, lookup, st, depth + 1, [...stack, name], "include");
    else if (m.type === "a") { const a = await lookup(target, "A"); if (a.status === "nxdomain" || a.status === "nodata") st.voids++; }
    else if (m.type === "mx") {
      const mx = await lookup(target, "MX");
      if (mx.status === "nxdomain" || mx.status === "nodata") st.voids++;
      if (mx.answers.length > 10) st.findings.push(f("fail", "spf-syntax", name, `${m.raw}: ${mx.answers.length} MX hosts, limit 10`, "Use ip4/ip6 or fewer MX hosts; more than 10 MX names is a permerror (RFC 7208 § 4.6.4)."));
    }
  }
  if (p.modifiers.redirect) {
    if (all) st.findings.push(f("warn", "spf-redirect-ignored", name, `redirect=${p.modifiers.redirect} next to ${all.raw}`, "Drop either the all or the redirect; redirect is ignored when all is present (RFC 7208 § 6.1)."));
    else {
      st.lookups++;
      await walkOne(norm(p.modifiers.redirect), lookup, st, depth + 1, [...stack, name], "redirect");
    }
  }
}

function checkSpfSize(name, answers, rec, st) {
  for (const s of rec.strings) if (Buffer.byteLength(s) > 255) st.findings.push(f("fail", "spf-syntax", name, `one character-string is ${Buffer.byteLength(s)} bytes`, "Split the record into quoted strings of at most 255 bytes each (RFC 1035 § 3.3, RFC 7208 § 3.3)."));
  const total = Buffer.byteLength(name) + answers.reduce((n, a) => n + Buffer.byteLength(a.text), 0);
  if (total > 450) st.findings.push(f("warn", "spf-size", name, `${total} bytes of TXT at this name`, "Keep the name plus all TXT at it under about 450 bytes so the answer fits UDP (RFC 7208 § 3.4)."));
}

export async function auditSpf(name, lookup, { required = true, role = "sending domain" } = {}) {
  const st = await walkSpf(name, lookup);
  const out = [...st.findings];
  const top = st.top || { status: "unknown" };
  if (top.status === "unknown" || top.status === "error") {
    out.push(f("info", "dns-unknown", name, `TXT not captured (${top.status})`, "Capture the TXT answer for this name, or run with --live."));
    return { findings: out, lookups: null };
  }
  if (top.status !== "ok") {
    out.push(required
      ? f("fail", "spf-missing", name, `no v=spf1 record (${top.status}) on the ${role}`, `Publish one SPF record listing the senders that use ${name} as MAIL FROM, for example "v=spf1 include:<provider SPF name> ~all". A name that sends no mail can publish "v=spf1 -all" (RFC 7208 § 10.1.2).`)
      : f("warn", "spf-missing", name, `no v=spf1 record (${top.status})`, `If ${name} never sends mail, publish "v=spf1 -all" so nobody can use it as MAIL FROM (RFC 7208 § 10.1.2).`));
    return { findings: out, lookups: 0 };
  }
  if (top.count > 1) return { findings: out, lookups: null };
  if (st.lookups > SPF_LOOKUP_LIMIT) out.push(f("fail", "spf-too-many-lookups", name, `${st.lookups} DNS-querying terms across the include tree (limit ${SPF_LOOKUP_LIMIT})`, "Remove senders that no longer send, move third parties onto their own MAIL FROM subdomain, then consider flattening with a process that re-resolves. Over 10 is a permerror (RFC 7208 § 4.6.4)."));
  else if (st.unknown.length) out.push(f("warn", "spf-lookups-unknown", name, `at least ${st.lookups} lookups; not captured: ${st.unknown.join(", ")}`, "Capture the TXT answers for these includes, or run with --live, to get the full count."));
  else if (st.lookups >= 9) out.push(f("warn", "spf-lookups-near-limit", name, `${st.lookups} of ${SPF_LOOKUP_LIMIT} lookups used`, "One provider change can push this over 10. Trim unused includes now."));
  if (st.voids > SPF_VOID_LIMIT) out.push(f("fail", "spf-void-lookups", name, `${st.voids} lookups returned NXDOMAIN or no data (limit ${SPF_VOID_LIMIT})`, "Remove terms that point at names with no records; past two void lookups receivers return permerror (RFC 7208 § 4.6.4)."));
  if (st.macros.length) out.push(f("info", "spf-macro", name, st.macros, "Macro terms are evaluated per message; this audit counts each as one lookup but cannot follow it."));
  const q = top.all;
  if (q === "+") out.push(f("fail", "spf-pass-all", name, "+all", "Replace +all with ~all or -all. +all authorizes every host on the internet."));
  else if (q === "?") out.push(f("warn", "spf-neutral-all", name, "?all", "Use ~all or -all. ?all gives receivers no signal about unlisted hosts."));
  else if (q === null && !top.redirect) out.push(f("warn", "spf-no-all", name, "no all mechanism and no redirect", "End the record with ~all or -all; without one the default is ?all, neutral (RFC 7208 § 4.7)."));
  else if (q === "~") out.push(f("info", "spf-softfail", name, "~all", "Fine with DMARC at enforcement: DMARC decides. -all lets some receivers reject before DMARC runs, which also hides that mail from aggregate reports (RFC 9989 § 7.1)."));
  else if (q === "-") out.push(f("info", "spf-hardfail", name, "-all", "Forwarded mail can be rejected on SPF alone before DMARC evaluates an aligned DKIM pass (RFC 9989 § 7.1). Keep only if you accept that."));
  return { findings: out, lookups: st.unknown.length ? null : st.lookups, tree: st.tree };
}

// ---------- DMARC (RFC 9989) ----------

const DMARC_TAGS = new Set(["v", "p", "sp", "np", "t", "psd", "adkim", "aspf", "rua", "ruf", "fo"]);
const OBSOLETE = { pct: "use t=y in place of pct=0; drop pct=100", rf: "no replacement; remove it", ri: "no replacement; receivers report at least daily" };
const POLICIES = new Set(["none", "quarantine", "reject"]);
const STRENGTH = { none: 0, quarantine: 1, reject: 2 };

const isDmarc = (text) => /^v\s*=\s*DMARC1\s*(;|$)/.test(text); // case-sensitive per RFC 9989 § 4.8

// RFC 9989 § 4.10: names queried by the tree walk, starting name first.
export function treeWalkNames(start) {
  let labels = norm(start).split(".").filter(Boolean);
  const names = [labels.join(".")];
  labels = labels.length >= 8 ? labels.slice(labels.length - 7) : labels.slice(1);
  while (labels.length) { names.push(labels.join(".")); labels = labels.slice(1); }
  return [...new Set(names)];
}

export async function dmarcAt(name, lookup) {
  const r = await lookup(`_dmarc.${name}`, "TXT");
  const recs = r.answers.filter((a) => isDmarc(a.text));
  const near = r.answers.filter((a) => !isDmarc(a.text) && /^\s*v\s*=\s*dmarc1/i.test(a.text));
  return { name, status: r.status, recs, near, others: r.answers.filter((a) => !/^\s*v\s*=\s*dmarc1/i.test(a.text)) };
}

// Policy discovery (§ 4.10.1): Author Domain first, then the walk.
export async function discoverDmarc(author, lookup) {
  const seen = [];
  for (const n of treeWalkNames(author)) {
    const at = await dmarcAt(n, lookup);
    seen.push(at);
    if (at.recs.length === 1) return { found: at, at: n, isAuthor: n === norm(author), seen };
  }
  return { found: null, seen };
}

// Organizational Domain selection (§ 4.10.2).
export async function orgDomain(name, lookup) {
  const names = treeWalkNames(name);
  const found = [];
  for (const n of names) {
    const at = await dmarcAt(n, lookup);
    if (at.recs.length === 1) found.push({ n, tags: tagMap(parseTags(at.recs[0].text)) });
  }
  for (const { n, tags } of found) {
    if (tags.psd === "n") return n;
    if (tags.psd === "y" && n !== norm(name)) return names[names.indexOf(n) - 1] ?? n;
  }
  if (found.length) return found.reduce((a, b) => (a.n.split(".").length <= b.n.split(".").length ? a : b)).n;
  return norm(name);
}

export async function auditDmarc(domain, lookup, { isOrg = true } = {}) {
  const out = [];
  const d = norm(domain);
  const disc = await discoverDmarc(d, lookup);
  const own = disc.seen[0];
  if (own.recs.length > 1) out.push(f("fail", "dmarc-multiple", `_dmarc.${d}`, own.recs.map((r) => r.text), "Keep exactly one v=DMARC1 record. With two, receivers discard both and the domain has no policy (RFC 9989 § 4.10)."));
  for (const n of own.near) out.push(f("fail", "dmarc-invalid", `_dmarc.${d}`, n.text, "Start the record with exactly v=DMARC1 (case-sensitive, first tag); otherwise it is ignored (RFC 9989 § 4.7)."));
  for (const o of own.others) if (/^v=spf1/i.test(o.text)) out.push(f("warn", "dmarc-unrelated-txt", `_dmarc.${d}`, o.text, "Move this SPF record to the domain itself; it does nothing at _dmarc."));
  if (!disc.found) {
    if (own.status === "unknown") { out.push(f("info", "dns-unknown", `_dmarc.${d}`, "TXT not captured", "Capture _dmarc answers up the tree, or run with --live.")); return { findings: out, policy: null }; }
    out.push(f("fail", "dmarc-missing", `_dmarc.${d}`, `no usable DMARC record at ${d} or any parent`, `Publish "v=DMARC1; p=none; rua=mailto:dmarc-reports@${d}" to start collecting reports, then move up the ladder (RFC 9989 § 5.1).`));
    return { findings: out, policy: null };
  }
  const rec = disc.found.recs[0].text;
  const at = disc.at;
  const tags = parseTags(rec);
  const tm = tagMap(tags);
  const name = `_dmarc.${at}`;
  if (!disc.isAuthor) out.push(f("info", "dmarc-inherited", `_dmarc.${d}`, `no record at ${d}; ${name} applies (${tm.sp ? "sp" : "p"})`, `Publish a record at _dmarc.${d} if this domain needs its own policy or reports.`));
  else if (!isOrg && tm.sp !== undefined) out.push(f("info", "dmarc-sp-ignored", name, `sp=${tm.sp} on a subdomain record`, "sp only applies on an Organizational Domain record; here it is ignored (RFC 9989 § 4.7)."));
  // Inherited records were already audited at their own name; only report policy effects here.
  const local = disc.isAuthor;
  const seen = new Set();
  if (local) for (const t of tags) {
    const k = t.key.toLowerCase();
    if (seen.has(k)) out.push(f("warn", "dmarc-invalid", name, `duplicate ${k}= tag`, `Keep one ${k}=.`));
    seen.add(k);
    if (k in OBSOLETE) out.push(f("warn", "dmarc-obsolete-tag", name, `${k}=${t.value}`, `Remove ${k}=: RFC 9989 made it historic and receivers ignore it; ${OBSOLETE[k]} (RFC 9989 § A.6, § C.5.2).${k === "pct" && t.value !== "100" ? " A partial pct no longer softens anything: RFC 9989 receivers apply the full policy." : ""}`));
    else if (!DMARC_TAGS.has(k)) out.push(f("info", "dmarc-unknown-tag", name, `${t.key}=${t.value ?? ""}`, "Unknown tags are ignored (RFC 9989 § 4.7). Remove it if it is a typo."));
  }
  if (local) for (const k of ["p", "sp", "np"]) if (tm[k] !== undefined && !POLICIES.has(String(tm[k]).toLowerCase())) out.push(f("fail", "dmarc-invalid", name, `${k}=${tm[k]}`, `${k} must be none, quarantine or reject (RFC 9989 § 4.7).`));
  if (local) for (const k of ["adkim", "aspf"]) if (tm[k] !== undefined && !/^[rs]$/i.test(tm[k] ?? "")) out.push(f("warn", "dmarc-invalid", name, `${k}=${tm[k]}`, `${k} must be r or s; the invalid value falls back to r (RFC 9989 § 4.8).`));
  const policyOf = (tag) => (POLICIES.has(String(tm[tag] ?? "").toLowerCase()) ? tm[tag].toLowerCase() : null);
  const p = policyOf("p");
  const rua = tm.rua ? tm.rua.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const sp = policyOf("sp") ?? p ?? "none";
  const np = policyOf("np") ?? policyOf("sp") ?? p ?? "none";
  const applied = local ? (p ?? "none") : sp;
  if (local && !p) out.push(f(rua.length ? "warn" : "fail", "dmarc-p-missing", name, `no valid p= tag${rua.length ? "" : " and no rua"}`, rua.length ? "Add p=none (or stronger). Without p, receivers act as p=none (RFC 9989 § 4.10.1)." : "Add p= and rua=. With neither valid, receivers do no DMARC processing (RFC 9989 § 4.10.1)."));
  if (applied === "none") out.push(f("warn", "dmarc-p-none", local ? name : `_dmarc.${d}`, `effective policy for ${d} is none${local ? "" : ` (from ${name})`}`, `Anyone can send as ${d} and receivers take no action. Safe order: collect rua reports, align every legitimate stream, then p=quarantine (optionally t=y first), then p=reject (RFC 9989 § 5.1, § 7.4).`));
  if (local && tm.t?.toLowerCase() === "y") out.push(f("info", "dmarc-testing", name, "t=y", "Test mode: validators apply one level below p. Remove t=y once reports show legitimate mail passing (RFC 9989 § 4.7)."));
  if (local && !rua.length) out.push(f("warn", "dmarc-no-rua", name, "no rua= tag", `Add rua=mailto:<mailbox you read>. Without rua, receivers MUST NOT send aggregate reports and you cannot see who sends as ${at} (RFC 9989 § 4.7).`));
  if (local && isOrg) {
    if (p && STRENGTH[sp] < STRENGTH[p]) out.push(f("warn", "dmarc-sp-weaker", name, `p=${p} but sp=${sp}`, `Subdomains of ${at} get a weaker policy than the domain. Raise sp or remove it so it inherits p (RFC 9989 § 4.7).`));
    if (STRENGTH[np] < 2) out.push(f("info", "dmarc-np", name, `non-existent subdomains get ${np}`, "Consider np=reject: it rejects mail from made-up subdomains without touching real ones (RFC 9989 § 4.7)."));
    if (tm.psd === "y") out.push(f("warn", "dmarc-psd", name, "psd=y", "psd=y declares a public suffix. Remove it unless you operate a PSD (RFC 9989 § 5.2)."));
  }
  if (local) for (const uri of rua) out.push(...(await checkReportUri(at, uri, lookup, name)));
  return { findings: out, policy: { at, record: rec, p, sp, np, applied, testing: tm.t?.toLowerCase() === "y", aspf: (tm.aspf || "r").toLowerCase(), adkim: (tm.adkim || "r").toLowerCase(), rua } };
}

async function checkReportUri(policyDomain, uri, lookup, name) {
  const m = uri.match(/^mailto:[^@]+@([^!,\s]+)/i);
  if (!m) return /^https?:/i.test(uri) ? [] : [f("warn", "dmarc-invalid", name, `rua ${uri}`, "Use a mailto: URI; receivers MUST support mailto and ignore schemes they do not (RFC 9989 § 4.6).")];
  const host = norm(m[1]);
  const [a, b] = await Promise.all([orgDomain(policyDomain, lookup), orgDomain(host, lookup)]);
  if (a === b || host === norm(policyDomain) || host.endsWith(`.${a}`)) return [];
  const auth = `${policyDomain}._report._dmarc.${host}`;
  const r = await lookup(auth, "TXT");
  if (r.status === "unknown") return [f("info", "dmarc-rua-unverified", auth, `rua goes to ${host}; authorization not captured`, `Capture TXT at ${auth}, or run with --live.`)];
  if (r.answers.some((x) => isDmarc(x.text))) return [];
  const wild = await lookup(`*._report._dmarc.${host}`, "TXT");
  if (wild.answers.some((x) => isDmarc(x.text))) return [];
  return [f("warn", "dmarc-rua-unauthorized", auth, `rua=${uri} is outside ${policyDomain} and ${auth} has no v=DMARC1 record`, `Ask the report receiver to publish "v=DMARC1;" at ${auth}; until then receivers ignore this URI (RFC 9990 § 4).`)];
}

// ---------- DKIM (RFC 6376, 8301, 8463) ----------

export function decodeDkimKey(k, p) {
  const b64 = p.replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { error: "p= is not valid base64" };
  const der = Buffer.from(b64, "base64");
  if (k === "ed25519") return der.length === 32 ? { type: "ed25519", bits: 256 } : { error: `ed25519 key is ${der.length} bytes, expected 32` };
  for (const type of ["spki", "pkcs1"]) {
    try {
      const key = createPublicKey({ key: der, format: "der", type });
      if (key.asymmetricKeyType !== "rsa") return { error: `key type ${key.asymmetricKeyType} under k=rsa` };
      return { type: "rsa", bits: key.asymmetricKeyDetails.modulusLength, exponent: Number(key.asymmetricKeyDetails.publicExponent) };
    } catch { /* try the next encoding */ }
  }
  return { error: "p= does not decode to an RSA public key" };
}

export async function auditDkim(domain, selectors, lookup) {
  const out = [];
  const d = norm(domain);
  if (!selectors.length) {
    out.push(f("info", "dkim-selectors-unknown", `*._domainkey.${d}`, "no selectors given", "DNS cannot list selectors. Read s= from a real message's DKIM-Signature header or the ESP's DNS setup page, then re-run with --selector."));
    return out;
  }
  for (const s of selectors) {
    const name = `${s}._domainkey.${d}`;
    const r = await lookup(name, "TXT");
    if (r.status === "unknown" || r.status === "error") { out.push(f("info", "dns-unknown", name, `TXT not captured (${r.status})`, "Capture this selector's TXT, or run with --live.")); continue; }
    if (r.status !== "ok") { out.push(f("warn", "dkim-selector-missing", name, r.status, "No key at this selector. Check the s= in a real signature; if this selector is retired, nothing to do.")); continue; }
    const recs = r.answers.filter((a) => /(^|;)\s*(v\s*=\s*DKIM1|p\s*=)/i.test(a.text));
    if (!recs.length) { out.push(f("warn", "dkim-selector-missing", name, r.answers.map((a) => a.text), "TXT here is not a DKIM key record.")); continue; }
    if (recs.length > 1) { out.push(f("fail", "dkim-multiple", name, recs.map((a) => a.text), "Publish exactly one key record per selector; several give undefined results (RFC 6376 § 3.6.2).")); continue; }
    const tags = parseTags(recs[0].text);
    const tm = tagMap(tags);
    const via = r.via?.length ? ` (via CNAME ${r.via.join(" -> ")})` : "";
    if (tm.v !== undefined && (tm.v !== "DKIM1" || tags[0].key !== "v")) { out.push(f("fail", "dkim-key-invalid", name, `v=${tm.v}`, "v= must be exactly DKIM1 and the first tag, or the record is discarded (RFC 6376 § 3.6.1).")); continue; }
    if (tm.s != null && !tm.s.split(":").map((x) => x.trim()).some((x) => x === "email" || x === "*")) out.push(f("fail", "dkim-key-invalid", name, `s=${tm.s}`, "s= must include email or *; verifiers ignore the record otherwise (RFC 6376 § 3.6.1)."));
    if (tm.h != null && !tm.h.split(":").map((x) => x.trim().toLowerCase()).includes("sha256")) out.push(f("fail", "dkim-sha1-only", name, `h=${tm.h}`, "Allow sha256 (h=sha256 or drop h=). rsa-sha1 MUST NOT be used (RFC 8301 § 3.1)."));
    if (tm.t != null && tm.t.split(":").map((x) => x.trim()).includes("y")) out.push(f("warn", "dkim-testing", name, `t=${tm.t}`, "Remove t=y once signing works: verifiers MUST treat this domain's mail like unsigned mail (RFC 6376 § 3.6.1)."));
    if (!tm.p) { out.push(f("warn", "dkim-revoked", name, "p= is empty", "This key is revoked: every signature with this selector fails. Fine for a retired selector; wrong if anything still signs with it (RFC 6376 § 3.6.1).")); continue; }
    const k = (tm.k || "rsa").toLowerCase();
    if (k !== "rsa" && k !== "ed25519") { out.push(f("fail", "dkim-key-invalid", name, `k=${tm.k}`, "Use k=rsa or k=ed25519; verifiers ignore unknown key types (RFC 6376 § 3.6.1, RFC 8463).")); continue; }
    const key = decodeDkimKey(k, tm.p);
    if (key.error) { out.push(f("fail", "dkim-key-invalid", name, key.error, "Republish the public key exactly as the signer generated it; split long keys into several quoted strings in one TXT record.")); continue; }
    if (key.type === "ed25519") out.push(f("info", "dkim-ed25519", name, `Ed25519 key${via}`, "Good (RFC 8463). Not every receiver verifies Ed25519 yet, so keep an RSA-2048 selector signing alongside (RFC 8463 § 6)."));
    else if (key.bits < 1024) out.push(f("fail", "dkim-key-short", name, `RSA ${key.bits} bits${via}`, "Rotate to a 2048-bit key on a new selector. Verifiers MUST NOT accept keys under 1024 bits (RFC 8301 § 3.2)."));
    else if (key.bits < 2048) out.push(f("warn", "dkim-key-1024", name, `RSA ${key.bits} bits${via}`, "Rotate to 2048 bits on a new selector, keep the old key published through the overlap, then remove it (RFC 8301 § 3.2, RFC 6376 § 3.1)."));
    else out.push(f("info", "dkim-key-ok", name, `RSA ${key.bits} bits${via}`, "No change needed."));
  }
  return out;
}

// ---------- BIMI, MTA-STS, TLS-RPT ----------

export async function auditBimi(domain, lookup, dmarc) {
  const name = `default._bimi.${norm(domain)}`;
  const r = await lookup(name, "TXT");
  if (r.status === "unknown") return [f("info", "dns-unknown", name, "TXT not captured", "Capture it, or run with --live.")];
  const recs = r.answers.filter((a) => /^v\s*=\s*BIMI1/i.test(a.text));
  if (!recs.length) return [f("info", "bimi-absent", name, r.status, "Optional. BIMI needs DMARC at quarantine or reject first, and most mailbox providers also want a mark certificate (a=).")];
  if (recs.length > 1) return [f("fail", "bimi-invalid", name, recs.map((x) => x.text), "Publish one BIMI record per selector.")];
  const out = [];
  const tags = parseTags(recs[0].text);
  const tm = tagMap(tags);
  if (tags[0].key !== "v" || tm.v !== "BIMI1") out.push(f("fail", "bimi-invalid", name, recs[0].text, "Start with v=BIMI1."));
  if (tm.l && !/^https:\/\/[^/]+\/.+\.svg$/i.test(tm.l)) out.push(f("fail", "bimi-invalid", name, `l=${tm.l}`, "l= must be an https URL to an SVG Tiny PS file (BIMI draft-14 § 4.3)."));
  if (tm.a && !/^https:\/\//i.test(tm.a)) out.push(f("fail", "bimi-invalid", name, `a=${tm.a}`, "a= must be an https URL to the evidence document (BIMI draft-14 § 4.3)."));
  if (!tm.a) out.push(f("info", "bimi-no-evidence", name, "no a= mark certificate", "Several mailbox providers show the logo only with a VMC or CMC in a=."));
  if (dmarc && (STRENGTH[dmarc.applied] < 1 || dmarc.testing)) out.push(f("warn", "bimi-dmarc-not-enforced", name, `DMARC applied policy is ${dmarc.applied}${dmarc.testing ? " with t=y" : ""}`, "BIMI is ignored until DMARC is at quarantine or reject without test mode."));
  return out;
}

export function parseMtaStsPolicy(text) {
  const out = { mx: [], errors: [] };
  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;
    const m = line.match(/^([a-z_]+):\s*(.*?)\s*$/i);
    if (!m) { out.errors.push(`bad line: ${line}`); continue; }
    if (m[1] === "mx") out.mx.push(norm(m[2])); else out[m[1]] = m[2];
  }
  if (out.version !== "STSv1") out.errors.push("version must be STSv1");
  if (!["enforce", "testing", "none"].includes(out.mode)) out.errors.push(`mode must be enforce, testing or none (got ${out.mode ?? "nothing"})`);
  if (!/^\d+$/.test(out.max_age ?? "") || Number(out.max_age) > MTA_STS_MAX_AGE) out.errors.push(`max_age must be an integer 0..${MTA_STS_MAX_AGE}`);
  if (out.mode !== "none" && !out.mx.length) out.errors.push("at least one mx: line is required");
  return out;
}
const mxMatches = (host, pattern) => (pattern.startsWith("*.") ? parentOf(host) === pattern.slice(2) : host === pattern);

export async function auditMtaSts(domain, lookup, policyText, mxHosts) {
  const d = norm(domain);
  const name = `_mta-sts.${d}`;
  const r = await lookup(name, "TXT");
  if (r.status === "unknown") return [f("info", "dns-unknown", name, "TXT not captured", "Capture it, or run with --live.")];
  const recs = r.answers.filter((a) => /^v\s*=\s*STSv1/.test(a.text));
  if (!recs.length) return [f("info", "mta-sts-absent", name, r.status, "Optional; protects mail sent TO this domain. Publish a policy file at https://mta-sts.<domain>/.well-known/mta-sts.txt and this TXT with an id (RFC 8461).")];
  if (recs.length > 1) return [f("fail", "mta-sts-invalid", name, recs.map((x) => x.text), "Exactly one STSv1 record; with more, senders assume no policy (RFC 8461 § 3.1).")];
  const out = [];
  const tm = tagMap(parseTags(recs[0].text));
  if (!/^[A-Za-z0-9]{1,32}$/.test(tm.id || "")) out.push(f("fail", "mta-sts-invalid", name, `id=${tm.id ?? ""}`, "id must be 1-32 letters or digits; change it whenever the policy changes (RFC 8461 § 3.1)."));
  if (policyText == null) { out.push(f("info", "mta-sts-policy-unchecked", `mta-sts.${d}`, "policy file not supplied", "Supply the policy text under policies in the input, or run with --live.")); return out; }
  const pol = parseMtaStsPolicy(policyText);
  for (const e of pol.errors) out.push(f("fail", "mta-sts-policy-invalid", `mta-sts.${d}`, e, "Fix the policy file (RFC 8461 § 3.2). Update the file before changing the TXT id (RFC 8461 § 8.1)."));
  if (pol.mode === "testing") out.push(f("info", "mta-sts-testing", `mta-sts.${d}`, "mode: testing", "Move to enforce once TLS-RPT reports show no failures."));
  if (pol.mode === "enforce" && mxHosts) for (const h of mxHosts) if (!pol.mx.some((p) => mxMatches(h, p))) out.push(f("fail", "mta-sts-mx-mismatch", `mta-sts.${d}`, `MX ${h} matches no mx: line`, `Add "mx: ${h}" to the policy; under enforce, senders refuse to deliver to it (RFC 8461 § 4.1).`));
  return out;
}

export async function auditTlsRpt(domain, lookup, hasMtaSts) {
  const name = `_smtp._tls.${norm(domain)}`;
  const r = await lookup(name, "TXT");
  if (r.status === "unknown") return [f("info", "dns-unknown", name, "TXT not captured", "Capture it, or run with --live.")];
  const recs = r.answers.filter((a) => /^v\s*=\s*TLSRPTv1/.test(a.text));
  if (!recs.length) return [f(hasMtaSts ? "warn" : "info", "tls-rpt-absent", name, r.status, `Publish "v=TLSRPTv1; rua=mailto:tls-reports@${norm(domain)}" to get reports of TLS failures on mail sent to you (RFC 8460).`)];
  if (recs.length > 1) return [f("fail", "tls-rpt-invalid", name, recs.map((x) => x.text), "Exactly one TLSRPTv1 record; with more, senders assume none (RFC 8460 § 3).")];
  const tm = tagMap(parseTags(recs[0].text));
  const uris = (tm.rua || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!uris.length || uris.some((u) => !/^(mailto:[^@\s]+@\S+|https:\/\/\S+)$/i.test(u))) return [f("fail", "tls-rpt-invalid", name, recs[0].text, "rua= needs one or more mailto: or https: URIs (RFC 8460 § 3).")];
  return [];
}

// ---------- separation and housekeeping ----------

async function auditSeparation(input, lookup, streams) {
  const out = [];
  const root = norm(input.domain);
  const tx = streams.filter((s) => s.kind === "transactional");
  const bulk = streams.filter((s) => s.kind === "bulk");
  if (!tx.length || !bulk.length) out.push(f("info", "separation-unknown", root, "transactional and bulk streams not both declared", "Declare streams in the input to check that transactional and bulk mail use separate domains."));
  for (const t of tx) for (const b of bulk) {
    if (t.from === b.from) out.push(f("warn", "separation-shared-domain", t.from, `transactional and bulk both send as ${t.from}`, `Move transactional mail (logins, receipts) to its own subdomain such as auth.${root}, with its own DKIM selector and return-path, so a bulk complaint spike does not hold up logins.`));
    else if (t.returnPath === b.returnPath) out.push(f("warn", "separation-shared-domain", t.returnPath, "transactional and bulk share one return-path", "Give each stream its own return-path subdomain so bounces and reputation stay apart."));
  }
  for (const s of streams) {
    if (!s.trackingHost) continue;
    const host = norm(s.trackingHost);
    const r = await lookup(host, "CNAME");
    const target = r.answers[0] ? ` -> ${r.answers[0]}` : "";
    if (parentOf(host) === root) out.push(f("warn", "tracking-on-root", host, `${s.kind || "stream"} click tracking at ${host}${target}`, `Tracking hosts usually CNAME to a redirect service shared by many senders, and its reputation lands on ${root}. Put it under the bulk subdomain (for example links.news.${root}) and keep transactional mail untracked.`));
    if (s.kind === "transactional") out.push(f("warn", "tracking-on-transactional", host, `transactional stream rewrites links through ${host}${target}`, "Turn off click and open tracking on transactional mail; rewritten links in logins and receipts add risk for no insight."));
  }
  const apex = await lookup(root, "CNAME");
  if (apex.status === "ok") out.push(f("fail", "cname-at-apex", root, `CNAME ${apex.answers[0]}`, "A CNAME cannot sit at the zone apex next to MX, TXT and SOA (RFC 1034 § 3.6.2). Use the DNS host's ALIAS or flattening feature, or A records."));
  const txt = await lookup(root, "TXT");
  if (txt.status !== "unknown" && txt.status !== "error") {
    if (!txt.answers.some((a) => /^google-site-verification=/.test(a.text))) out.push(f("warn", "postmaster-unverified", root, "no google-site-verification TXT at the root", "Verify the domain in Google Postmaster Tools to see Gmail's spam rate and compliance status. Verification can also use a CNAME; check that before acting."));
    else out.push(f("info", "postmaster-verified", root, "google-site-verification TXT present", "Make sure someone who reads Postmaster Tools has access."));
  }
  return out;
}

// ---------- orchestration ----------

function f(severity, code, name, evidence, fix) { return { severity, code, name, evidence, fix }; }

export function normalizeInput(input) {
  const domain = norm(input?.domain);
  if (!domain) throw new Error("input needs a domain");
  const raw = input.streams?.length ? input.streams : [{ kind: input.kind, from: domain, returnPath: input.returnPath, selectors: input.selectors, trackingHost: input.trackingHost }];
  const streams = raw.map((s) => ({ kind: s.kind, from: norm(s.from || domain), returnPath: norm(s.returnPath || s.from || domain), selectors: s.selectors || [], trackingHost: s.trackingHost }));
  return { domain, streams, policies: input.policies || {} };
}

export async function audit(rawInput, lookup) {
  const input = normalizeInput(rawInput);
  const { domain, streams } = input;
  const findings = [];
  const spfDone = new Set();
  const dkimDone = new Set();
  const facts = { spfLookups: {}, dmarc: {} };

  const rootDmarc = await auditDmarc(domain, lookup, { isOrg: true });
  findings.push(...rootDmarc.findings);
  facts.dmarc[domain] = rootDmarc.policy;
  const orgRoot = await orgDomain(domain, lookup);

  for (const s of streams) {
    if (s.from !== domain && !(s.from in facts.dmarc)) {
      const sd = await auditDmarc(s.from, lookup, { isOrg: false });
      findings.push(...sd.findings);
      facts.dmarc[s.from] = sd.policy;
    }
    const pol = facts.dmarc[s.from] ?? rootDmarc.policy;
    if (!spfDone.has(s.returnPath)) {
      spfDone.add(s.returnPath);
      const sp = await auditSpf(s.returnPath, lookup, { required: true, role: "return-path (MAIL FROM) domain" });
      findings.push(...sp.findings);
      facts.spfLookups[s.returnPath] = sp.lookups;
    }
    if (s.returnPath !== s.from && pol) {
      const [a, b] = await Promise.all([orgDomain(s.from, lookup), orgDomain(s.returnPath, lookup)]);
      const strict = pol?.aspf === "s";
      if (a !== b || strict) findings.push(f("warn", "spf-unaligned", s.returnPath, `return-path ${s.returnPath} vs From ${s.from}${strict ? " (aspf=s needs an exact match)" : ""}`, `SPF can pass but does not align for DMARC, so DMARC rests on DKIM alone. Use a return-path under ${a}, such as bounce.${s.from}, pointed at the ESP (RFC 9989 § 3.2.10).`));
    }
    const fresh = s.selectors.filter((x) => !dkimDone.has(`${x}._domainkey.${s.from}`));
    for (const x of fresh) dkimDone.add(`${x}._domainkey.${s.from}`);
    const noneKey = `*._domainkey.${s.from}`;
    if (!s.selectors.length && !dkimDone.has(noneKey)) dkimDone.add(noneKey);
    else if (!fresh.length) continue;
    findings.push(...(await auditDkim(s.from, fresh, lookup)));
  }
  if (!spfDone.has(domain)) {
    spfDone.add(domain);
    const sp = await auditSpf(domain, lookup, { required: false });
    findings.push(...sp.findings);
    facts.spfLookups[domain] = sp.lookups;
  }

  const mx = await lookup(domain, "MX");
  const mxHosts = mx.status === "ok" ? mx.answers.map((a) => a.exchange).filter(Boolean) : mx.status === "unknown" ? null : [];
  if (mx.status === "nxdomain" || mx.status === "nodata") findings.push(f("info", "mx-absent", domain, mx.status, "This domain receives no mail, so replies to it go nowhere. Publish MX if people reply, or a null MX (RFC 7505) if they never should."));

  findings.push(...(await auditBimi(domain, lookup, rootDmarc.policy)));
  const sts = await auditMtaSts(domain, lookup, input.policies[domain] ?? null, mxHosts);
  findings.push(...sts);
  findings.push(...(await auditTlsRpt(domain, lookup, !sts.some((x) => x.code === "mta-sts-absent" || x.code === "dns-unknown"))));
  findings.push(...(await auditSeparation(input, lookup, streams)));

  const sorted = rankFindings(findings);
  const counts = { fail: 0, warn: 0, info: 0 };
  for (const x of sorted) counts[x.severity]++;
  return { domain, orgDomain: orgRoot, counts, exit: exitCode(sorted), facts, findings: sorted };
}

export function rankFindings(findings) {
  return findings.map((x, i) => [x, i]).sort(([a, i], [b, j]) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || rankOf(a.code) - rankOf(b.code) || i - j).map(([x]) => x);
}
export const exitCode = (findings) => (findings.some((x) => x.severity === "fail") ? 2 : findings.some((x) => x.severity === "warn") ? 1 : 0);

// ---------- CLI ----------

const USAGE = `usage: audit-dns.mjs <input.json | ->
       audit-dns.mjs --live <domain> [--selector s]... [--return-path d]
Input JSON: { "domain", "selectors"?, "returnPath"?, "streams"?, "records": { name: {TXT,MX,CNAME,A} | null }, "policies"? }`;

export function parseArgs(argv) {
  const a = { selectors: [], file: null, live: null, returnPath: null };
  const need = (i, flag) => { if (argv[i] === undefined || argv[i].startsWith("--")) throw new Error(`${flag} needs a value`); return argv[i]; };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--live") a.live = need(++i, t);
    else if (t === "--selector") a.selectors.push(need(++i, t));
    else if (t === "--return-path") a.returnPath = need(++i, t);
    else if (t === "--help" || t === "-h") a.help = true;
    else if (t.startsWith("--")) throw new Error(`unknown flag ${t}`);
    else if (a.file === null) a.file = t;
    else throw new Error(`unexpected argument ${t}`);
  }
  return a;
}

export async function main(argv, { stdin = () => readFileSync(0, "utf8") } = {}) {
  let args;
  try { args = parseArgs(argv); } catch (e) { return { code: 2, stderr: `${e.message}\n${USAGE}` }; }
  if (args.help) return { code: 0, stdout: USAGE };
  let input, lookup;
  if (args.live) {
    if (args.file) return { code: 2, stderr: `pass either an input file or --live, not both\n${USAGE}` };
    input = { domain: args.live, selectors: args.selectors, returnPath: args.returnPath || undefined, policies: {} };
    lookup = await makeLiveResolver();
    try { input.policies[norm(args.live)] = await fetchMtaStsPolicy(args.live); } catch { /* reported as unchecked or absent */ }
  } else {
    if (!args.file) return { code: 2, stderr: `no input file; this script resolves DNS only with --live <domain>\n${USAGE}` };
    try {
      input = JSON.parse(args.file === "-" ? stdin() : readFileSync(args.file, "utf8"));
    } catch (e) { return { code: 2, stderr: `cannot read input: ${e.message}` }; }
    if (args.selectors.length) input.selectors = [...(input.selectors || []), ...args.selectors];
    if (args.returnPath) input.returnPath = args.returnPath;
    lookup = makeMapResolver(input.records || {});
  }
  try {
    const report = await audit(input, lookup);
    return { code: report.exit, stdout: JSON.stringify(report, null, 2) };
  } catch (e) { return { code: 2, stderr: `audit failed: ${e.message}` }; }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const r = await main(process.argv.slice(2));
  if (r.stdout) console.log(r.stdout);
  if (r.stderr) console.error(r.stderr);
  process.exit(r.code);
}
