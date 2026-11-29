#!/usr/bin/env node
// DMARC aggregate reports (RFC 7489 appendix C, RFC 9990) -> per-source
// alignment table and an enforcement-readiness verdict.
// Usage: dmarc-rua.mjs [--known known.json] [--min-days N] report.xml [report.xml.gz report.zip ...]
// Exit: 0 ready, 1 review or unknown, 2 not ready or unreadable input. Offline only.
import { readFileSync } from "node:fs";
import { gunzipSync, inflateRawSync } from "node:zlib";

// 16 MB per decompressed report, the ceiling dmarcguardhq/parse-dmarc uses
// against decompression bombs.
export const MAX_XML_BYTES = 16 * 1024 * 1024;

export const DEFAULTS = {
  min_days: 14, // starting construction: two weeks so weekly senders show up
  min_reports: 2, // starting construction: more than one reporter's view
  pass_share_line: 0.95, // starting construction: forwarding breaks SPF on some mail
  min_source_messages: 10, // starting construction: below this a failing source is noise
};

export function unwrap(buf) {
  if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    return gunzipSync(buf, { maxOutputLength: MAX_XML_BYTES }).toString("utf8");
  }
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return unzipFirstXml(buf);
  if (buf.length > MAX_XML_BYTES) throw new Error(`report over ${MAX_XML_BYTES} bytes`);
  return buf.toString("utf8");
}

// Minimal zip reader: central directory, stored or deflate, first *.xml entry.
function unzipFirstXml(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("zip: no end of central directory");
  const entries = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < entries; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error("zip: bad central directory");
    const method = buf.readUInt16LE(off + 10);
    const csize = buf.readUInt32LE(off + 20);
    const usize = buf.readUInt32LE(off + 24);
    const nlen = buf.readUInt16LE(off + 28);
    const xlen = buf.readUInt16LE(off + 30);
    const clen = buf.readUInt16LE(off + 32);
    const local = buf.readUInt32LE(off + 42);
    const name = buf.subarray(off + 46, off + 46 + nlen).toString("utf8");
    off += 46 + nlen + xlen + clen;
    if (!/\.xml$/i.test(name)) continue;
    if (usize > MAX_XML_BYTES) throw new Error(`zip: ${name} declares ${usize} bytes, over the ${MAX_XML_BYTES} ceiling`);
    const lnlen = buf.readUInt16LE(local + 26);
    const lxlen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lnlen + lxlen, local + 30 + lnlen + lxlen + csize);
    if (method === 0) return data.toString("utf8");
    if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_XML_BYTES }).toString("utf8");
    throw new Error(`zip: unsupported compression method ${method}`);
  }
  throw new Error("zip: no XML file in archive");
}

const decode = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const blocks = (xml, tag) => [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
const text = (xml, tag) => { const b = blocks(xml ?? "", tag)[0]; return b === undefined ? null : decode(b.replace(/<[^>]+>/g, "")).trim(); };

export function parseReport(xml) {
  const clean = String(xml).replace(/<\?[\s\S]*?\?>/g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/<(\/?)[A-Za-z_][\w.-]*:/g, (_, slash) => `<${slash}`);
  const fb = blocks(clean, "feedback")[0];
  if (fb === undefined) throw new Error("not a DMARC aggregate report: no <feedback> element");
  const meta = blocks(fb, "report_metadata")[0] ?? "";
  const pol = blocks(fb, "policy_published")[0] ?? "";
  const range = blocks(meta, "date_range")[0] ?? "";
  const records = blocks(fb, "record").map((rec) => {
    const row = blocks(rec, "row")[0] ?? "";
    const pe = blocks(row, "policy_evaluated")[0] ?? "";
    const ids = blocks(rec, "identifiers")[0] ?? "";
    const ar = blocks(rec, "auth_results")[0] ?? "";
    return {
      source_ip: text(row, "source_ip"),
      count: Number(text(row, "count") ?? 0),
      disposition: text(pe, "disposition"),
      dkim: text(pe, "dkim"),
      spf: text(pe, "spf"),
      overrides: blocks(pe, "reason").map((r) => text(r, "type")).filter(Boolean),
      header_from: (text(ids, "header_from") ?? "").toLowerCase(),
      envelope_from: (text(ids, "envelope_from") ?? "").toLowerCase() || null,
      dkim_auth: blocks(ar, "dkim").map((d) => ({ domain: (text(d, "domain") ?? "").toLowerCase(), selector: text(d, "selector"), result: text(d, "result") })),
      spf_auth: blocks(ar, "spf").map((s) => ({ domain: (text(s, "domain") ?? "").toLowerCase(), result: text(s, "result") })),
    };
  });
  return {
    org_name: text(meta, "org_name"),
    report_id: text(meta, "report_id"),
    begin: Number(text(range, "begin") ?? NaN),
    end: Number(text(range, "end") ?? NaN),
    // urn:ietf:params:xml:ns:dmarc-2.0 marks an RFC 9990 report; RFC 7489 reports usually carry none.
    namespace: String(xml).match(/<(?:\w+:)?feedback[^>]*xmlns(?::\w+)?="([^"]+)"/)?.[1] ?? null,
    policy: {
      domain: text(pol, "domain"), p: text(pol, "p"), sp: text(pol, "sp"), np: text(pol, "np"),
      pct: text(pol, "pct"), testing: text(pol, "testing"),
      adkim: text(pol, "adkim"), aspf: text(pol, "aspf"),
    },
    records,
  };
}

function ipv4ToInt(ip) {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((x) => x >= 0 && x <= 255) ? ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3] : null;
}
export function inCidr(ip, cidr) {
  const [net, bitsRaw] = cidr.split("/");
  if (ip.includes(":") || net.includes(":")) {
    // IPv6: prefix match on expanded hextets, whole-hextet granularity.
    const expand = (a) => { const [h, t = ""] = a.toLowerCase().split("::"); const hs = h ? h.split(":") : []; const ts = t ? t.split(":") : []; return [...hs, ...Array(8 - hs.length - ts.length).fill("0"), ...ts].map((x) => x.padStart(4, "0")); };
    if (!ip.includes(":") || !net.includes(":")) return false;
    const n = Math.floor(Number(bitsRaw ?? 128) / 16);
    return expand(ip).slice(0, n).join(":") === expand(net).slice(0, n).join(":");
  }
  const a = ipv4ToInt(ip), b = ipv4ToInt(net);
  if (a === null || b === null) return false;
  const bits = Number(bitsRaw ?? 32);
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return ((a & mask) >>> 0) === ((b & mask) >>> 0);
}

export function analyze(reports, known = {}, overrides = {}) {
  const p = { ...DEFAULTS, ...overrides };
  const knownIps = known.ips ?? [];
  const knownDkim = (known.dkim_domains ?? []).map((d) => d.toLowerCase());
  const sources = new Map();
  let begin = Infinity, end = -Infinity, total = 0;
  const reporters = new Set();
  const policies = new Map();

  for (const r of reports) {
    if (Number.isFinite(r.begin)) begin = Math.min(begin, r.begin);
    if (Number.isFinite(r.end)) end = Math.max(end, r.end);
    if (r.org_name) reporters.add(r.org_name);
    if (r.policy.domain) policies.set(r.policy.domain, r.policy);
    for (const rec of r.records) {
      const key = `${rec.source_ip}|${rec.header_from}`;
      const s = sources.get(key) ?? { source_ip: rec.source_ip, header_from: rec.header_from, messages: 0, dmarc_pass: 0, dkim_aligned: 0, spf_aligned: 0, dispositions: {}, dkim_domains: new Set(), selectors: new Set(), spf_domains: new Set(), overrides: new Set(), reporters: new Set(), known_dkim_pass: false };
      s.messages += rec.count;
      total += rec.count;
      if (rec.dkim === "pass") s.dkim_aligned += rec.count;
      if (rec.spf === "pass") s.spf_aligned += rec.count;
      if (rec.dkim === "pass" || rec.spf === "pass") s.dmarc_pass += rec.count;
      s.dispositions[rec.disposition ?? "unknown"] = (s.dispositions[rec.disposition ?? "unknown"] ?? 0) + rec.count;
      for (const d of rec.dkim_auth) {
        if (d.domain) s.dkim_domains.add(`${d.domain}=${d.result}`);
        if (d.selector) s.selectors.add(d.selector);
        if (d.result === "pass" && knownDkim.includes(d.domain)) s.known_dkim_pass = true;
      }
      for (const sp of rec.spf_auth) if (sp.domain) s.spf_domains.add(`${sp.domain}=${sp.result}`);
      for (const o of rec.overrides) s.overrides.add(o);
      if (r.org_name) s.reporters.add(r.org_name);
      sources.set(key, s);
    }
  }

  const table = [...sources.values()].map((s) => {
    const share = s.messages ? s.dmarc_pass / s.messages : 0;
    const knownIp = knownIps.some((c) => inCidr(s.source_ip ?? "", c));
    // Any aligned pass means the source holds your key or your SPF: it is yours
    // (or forwards your mail). A known IP or a passing known DKIM d= says the same.
    const yours = knownIp || s.known_dkim_pass || s.dmarc_pass > 0;
    let category;
    if (share >= p.pass_share_line) category = "aligned";
    else if (s.messages < p.min_source_messages) category = "noise";
    else if (yours) category = "yours_failing";
    else category = "unidentified_failing";
    // A pass for a domain that is not the From domain is authentication without
    // alignment: usually a vendor signing or bouncing as itself.
    const aligned = (d) => d === s.header_from || d.endsWith(`.${s.header_from}`) || s.header_from.endsWith(`.${d}`);
    const unalignedPass = [...s.dkim_domains, ...s.spf_domains].filter((x) => x.endsWith("=pass")).map((x) => x.slice(0, -5)).filter((d) => !aligned(d));
    const hint = category === "aligned" || category === "noise" ? null
      : unalignedPass.length ? `authenticates as ${[...new Set(unalignedPass)].join(", ")} but not as ${s.header_from}: have that sender sign DKIM with your domain or use your bounce domain`
      : "no passing authentication at all";
    return {
      source_ip: s.source_ip, header_from: s.header_from, messages: s.messages, hint,
      pass_share: Number(share.toFixed(4)), dkim_aligned: s.dkim_aligned, spf_aligned: s.spf_aligned,
      dispositions: s.dispositions, identified_by: knownIp ? "known_ip" : s.known_dkim_pass ? "known_dkim" : s.dmarc_pass > 0 ? "aligned_pass" : null,
      category, dkim: [...s.dkim_domains], selectors: [...s.selectors], spf: [...s.spf_domains],
      overrides: [...s.overrides], reporters: [...s.reporters],
    };
  }).sort((a, b) => b.messages - a.messages);

  const days = Number.isFinite(begin) && Number.isFinite(end) ? (end - begin) / 86400 : 0;
  const reasons = [];
  let verdict;
  const failingYours = table.filter((t) => t.category === "yours_failing");
  const unidentified = table.filter((t) => t.category === "unidentified_failing");
  if (failingYours.length) {
    verdict = "not_ready";
    for (const t of failingYours) reasons.push(`${t.source_ip} (${t.identified_by}) passes DMARC on ${(t.pass_share * 100).toFixed(1)}% of ${t.messages}; enforcement would quarantine or reject the rest`);
    for (const t of unidentified) reasons.push(`${t.source_ip} sends ${t.messages} as ${t.header_from} with no aligned pass; identify it too`);
  } else if (reports.length < p.min_reports || days < p.min_days) {
    verdict = "unknown";
    reasons.push(`${reports.length} report(s) covering ${days.toFixed(1)} days; need ${p.min_reports} reports over ${p.min_days} days`);
  } else if (unidentified.length) {
    verdict = "review";
    for (const t of unidentified) reasons.push(`${t.source_ip} sends ${t.messages} as ${t.header_from} with no aligned pass: a forgotten sender, a forwarder or spoofing; identify it before enforcing`);
  } else {
    verdict = "ready";
    reasons.push(`every source with ${p.min_source_messages}+ messages passes on ${p.pass_share_line * 100}%+ of its mail`);
  }
  const exit = verdict === "ready" ? 0 : verdict === "not_ready" ? 2 : 1;
  return {
    verdict, reasons, exit,
    coverage: { reports: reports.length, reporters: [...reporters], days: Number(days.toFixed(1)), messages: total },
    policies: Object.fromEntries(policies), params: p, sources: table,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const files = [];
  let known = {};
  const over = {};
  try {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === "--known") known = JSON.parse(readFileSync(args[++i], "utf8"));
      else if (args[i] === "--min-days") over.min_days = Number(args[++i]);
      else if (args[i] === "--live") throw new Error("this script has no live mode; fetch reports yourself and pass the files");
      else files.push(args[i]);
    }
    if (!files.length) throw new Error("no report files given");
    const reports = files.map((f) => parseReport(unwrap(readFileSync(f))));
    const out = analyze(reports, known, over);
    console.log(JSON.stringify(out, null, 2));
    process.exit(out.exit);
  } catch (e) {
    console.log(JSON.stringify({ error: e.message, next: "usage: dmarc-rua.mjs [--known known.json] [--min-days N] report.xml[.gz|.zip] ..." }));
    process.exit(2);
  }
}
