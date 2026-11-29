#!/usr/bin/env node
// Pre-send gate for one raw message. Offline: reads an .eml and an optional asset
// manifest, prints findings JSON, exits 0 (pass), 1 (review) or 2 (fail).
// Harm guarded: a broadcast that clips, can't be unsubscribed in one click, leaks the
// recipient address in its unsubscribe URL, or fails alignment goes to a whole list.
import { readFileSync } from "node:fs";

export const DEFAULTS = Object.freeze({
  clipBytes: 102 * 1024, // Gmail clips HTML over ~102 KB (practitioner-documented; Google publishes no number)
  nearClipBytes: 90 * 1024, // pack margin, so a merge field or link rewrite can't tip it over
  imageMaxBytes: 200 * 1024, // email-marketing-bible design checklist
  totalMaxBytes: 800 * 1024, // email-marketing-bible design checklist
});

// Heuristic: host labels ESPs commonly use for click-tracking redirects.
const TRACKING_PREFIX = /^(click|clicks|links?\d*|track|trk|t|c|url\d*|e|email|em|go|r)\./i;
const UNSUB_TEXT = /unsubscribe|opt[\s-]?out|preferences/i;
const SEV_RANK = { info: 0, warn: 1, fail: 2 };

// ---------- MIME ----------

export function splitHeadersBody(raw) {
  const text = raw.replace(/\r\n/g, "\n");
  const i = text.indexOf("\n\n");
  return i === -1 ? { head: text, body: "" } : { head: text.slice(0, i), body: text.slice(i + 2) };
}

export function parseHeaders(head) {
  const out = [];
  for (const line of head.split("\n")) {
    if (/^[ \t]/.test(line) && out.length) out[out.length - 1].value += " " + line.trim();
    else {
      const m = line.match(/^([!-9;-~]+):\s*(.*)$/);
      if (m) out.push({ name: m[1].toLowerCase(), value: m[2].trim() });
    }
  }
  return out;
}

const all = (headers, name) => headers.filter((h) => h.name === name).map((h) => h.value);
const one = (headers, name) => all(headers, name)[0];

export function headerParam(value = "", param) {
  const m = value.match(new RegExp(`(?:^|;)\\s*${param}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, "i"));
  return m ? (m[2] ?? m[1]) : undefined;
}

export function decodeBody(body, encoding = "") {
  const enc = encoding.toLowerCase().trim();
  if (enc === "base64") return Buffer.from(body.replace(/\s+/g, ""), "base64");
  if (enc === "quoted-printable") {
    const s = body.replace(/=\n/g, "");
    const bytes = [];
    for (let i = 0; i < s.length; i++) {
      const hex = s.slice(i + 1, i + 3);
      if (s[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) { bytes.push(parseInt(hex, 16)); i += 2; }
      else bytes.push(...Buffer.from(s[i], "utf8"));
    }
    return Buffer.from(bytes);
  }
  return Buffer.from(body, "utf8");
}

// Leaf parts of a message: [{ type, bytes, text }]. Nested multiparts are walked.
export function leafParts(raw, depth = 0) {
  const { head, body } = splitHeadersBody(raw);
  const headers = parseHeaders(head);
  const ctype = one(headers, "content-type") ?? "text/plain";
  const type = ctype.split(";")[0].trim().toLowerCase();
  if (type.startsWith("multipart/") && depth < 8) {
    const boundary = headerParam(ctype, "boundary");
    if (!boundary) return [];
    const parts = [];
    for (const c of body.split(`--${boundary}`).slice(1)) {
      if (c.startsWith("--")) break;
      parts.push(...leafParts(c.replace(/^\n/, ""), depth + 1));
    }
    return parts;
  }
  const bytes = decodeBody(body.replace(/\n$/, ""), one(headers, "content-transfer-encoding"));
  return [{ type, bytes, text: bytes.toString("utf8") }];
}

// ---------- domains and addresses ----------

export function addressOf(value = "") {
  const angle = value.match(/<([^>]+)>/);
  const bare = (angle ? angle[1] : value).trim();
  return /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(bare) ? bare.toLowerCase() : undefined;
}
export const domainOf = (addr) => addr?.split("@")[1]?.toLowerCase();

// Heuristic organizational domain: the last two labels. Wrong under a multi-label
// public suffix; pass orgDomain to override.
export function orgDomain(host, override) {
  if (!host) return undefined;
  const h = host.toLowerCase().replace(/\.$/, "");
  if (override && (h === override || h.endsWith("." + override))) return override;
  return h.split(".").slice(-2).join(".");
}

export function parseDkim(value) {
  const tags = {};
  for (const part of value.split(";")) {
    const m = part.match(/^\s*([a-z]+)\s*=\s*([\s\S]*)$/i);
    if (m) tags[m[1].toLowerCase()] = m[2].replace(/\s+/g, "");
  }
  return { d: tags.d?.toLowerCase(), h: (tags.h ?? "").toLowerCase().split(":").filter(Boolean) };
}

export function listUnsubscribeUris(value = "") {
  return [...value.matchAll(/<([^>]+)>/g)].map((m) => m[1].trim());
}

const ADDRESS_IN = /[^\s/@?=&<>"]+@[^\s/@?&<>"]+\.[a-z]{2,}/i;

// Does a URI carry an email address: raw, percent-encoded, or inside a base64 token?
// For mailto: URIs the mailbox itself is fine; only the query is checked.
export function exposesAddress(uri, recipient) {
  let s = uri;
  try { s = decodeURIComponent(uri); } catch { /* keep raw */ }
  const tail = /^mailto:/i.test(s) ? s.split("?").slice(1).join("?") : s.replace(/^[a-z]+:\/\/[^/]*/i, "");
  if (ADDRESS_IN.test(tail)) return true;
  if (recipient && tail.toLowerCase().includes(recipient)) return true;
  // Split with and without "/": base64url never contains it, standard base64 may.
  const toks = new Set([...tail.split(/[?=&;#.]/), ...tail.split(/[/?=&;#.]/)].filter((t) => /^[A-Za-z0-9+/_-]{12,}$/.test(t)));
  for (const tok of toks) {
    const text = Buffer.from(tok.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("latin1");
    if (ADDRESS_IN.test(text) || (recipient && text.toLowerCase().includes(recipient))) return true;
  }
  return false;
}

// ---------- HTML ----------

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[2] ?? m[3] ?? m[4] ?? "") : undefined;
};
const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return undefined; } };
const hostIn = (host, list) => list.some((h) => host === h || host.endsWith("." + h));

export function scanHtml(html) {
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => {
    const tag = m[0];
    const w = attr(tag, "width"), h = attr(tag, "height"), style = attr(tag, "style") ?? "";
    const tiny = ["0", "1"].includes(w) && ["0", "1"].includes(h);
    return { src: attr(tag, "src") ?? "", alt: attr(tag, "alt"), pixel: tiny || /display\s*:\s*none/i.test(style) };
  });
  const links = [...html.matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => ({
    href: attr(m[0], "href") ?? "",
    text: m[1].replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
  }));
  return { imgs, links };
}

// ---------- the gate ----------

export function checkMessage(raw, opts = {}) {
  const o = { ...DEFAULTS, stream: "bulk", allowHosts: [], formerEspHosts: [], burst: false, ...opts };
  const findings = [];
  const add = (severity, id, message, evidence) => findings.push({ id, severity, message, ...(evidence === undefined ? {} : { evidence }) });

  const headers = parseHeaders(splitHeadersBody(raw).head);
  const fromValues = all(headers, "from");
  const from = fromValues.length === 1 ? addressOf(fromValues[0]) : undefined;
  const recipient = addressOf(one(headers, "to") ?? "");
  const fromOrg = orgDomain(domainOf(from), o.orgDomain);
  if (!from) add("fail", "from-unparseable", `Need exactly one From header holding one address; found ${fromValues.length} header(s).`);

  const parts = leafParts(raw);
  const html = parts.find((p) => p.type === "text/html");
  const plain = parts.find((p) => p.type === "text/plain");
  const summary = { stream: o.stream, burst: o.burst, htmlBytes: html?.bytes.length ?? 0, plainText: Boolean(plain), images: 0, links: 0, assetBytesKnown: 0 };

  // --- message ---
  if (!html && !plain) add("fail", "no-body", "No text/html or text/plain part found.");
  if (html) {
    const n = html.bytes.length;
    if (n >= o.clipBytes) add("fail", "html-clip", `HTML is ${n} bytes; Gmail clips at about ${o.clipBytes}, hiding the footer and its unsubscribe link.`, n);
    else if (n >= o.nearClipBytes) add("warn", "html-near-clip", `HTML is ${n} bytes, ${o.clipBytes - n} bytes under Gmail's clip point.`, n);
  }
  if (html && !plain) add("warn", "no-plain-text", "No text/plain alternative part.");

  const { imgs, links } = html ? scanHtml(html.text) : { imgs: [], links: [] };
  summary.images = imgs.length;
  summary.links = links.length;
  const content = imgs.filter((i) => !i.pixel);
  const noAlt = content.filter((i) => i.alt === undefined);
  if (noAlt.length) add("warn", "img-missing-alt", `${noAlt.length} image(s) have no alt attribute.`, noAlt.map((i) => i.src));

  const pixels = imgs.filter((i) => i.pixel);
  if (pixels.length) {
    const hosts = [...new Set(pixels.map((p) => hostOf(p.src)))];
    if (o.burst) add("warn", "open-pixel-in-burst", "Open-tracking pixel on a burst send. Apple MPP inflates opens, so the pixel adds weight and little signal.", hosts);
    else add("info", "open-pixel", "Open-tracking pixel present.", hosts);
  }

  const manifest = o.assets?.assets ?? null;
  let total = 0;
  const unmeasured = [];
  for (const img of content) {
    const host = hostOf(img.src);
    if (!host) {
      if (!/^cid:/i.test(img.src)) add("warn", "img-bad-src", "Image src is not an absolute URL.", img.src);
      continue;
    }
    if (hostIn(host, o.formerEspHosts)) add("fail", "img-former-esp-cdn", "Image is hotlinked from a former ESP's CDN; it breaks when that account closes.", img.src);
    else if (orgDomain(host, o.orgDomain) !== fromOrg && !hostIn(host, o.allowHosts)) add("warn", "img-third-party-host", "Image is served from a host outside the From domain and the allow list.", img.src);
    if (!manifest) continue;
    const a = manifest[img.src];
    if (!a) { unmeasured.push(img.src); continue; }
    total += Number(a.bytes) || 0;
    if (a.bytes > o.imageMaxBytes) add("warn", "img-over-budget", `Image is ${a.bytes} bytes; per-image budget is ${o.imageMaxBytes}.`, img.src);
    if (a.contentType && !/^image\//i.test(a.contentType)) add("warn", "img-wrong-content-type", `Image is served as ${a.contentType}, not image/*.`, img.src);
  }
  summary.assetBytesKnown = total;
  if (!manifest && content.length) add("warn", "assets-not-measured", "No asset manifest, so image weight and content-type are unchecked.");
  if (unmeasured.length) add("warn", "assets-unmeasured", `${unmeasured.length} image(s) are missing from the manifest.`, unmeasured);
  if (total > o.totalMaxBytes) add("warn", "assets-total-over-budget", `Measured image weight is ${total} bytes; total budget is ${o.totalMaxBytes}.`, total);

  const trackingOrgs = new Set();
  for (const l of links) {
    const host = hostOf(l.href);
    if (host && TRACKING_PREFIX.test(host)) trackingOrgs.add(orgDomain(host, o.orgDomain));
  }
  const unalignedTracking = [...trackingOrgs].filter((d) => d !== fromOrg);
  if (trackingOrgs.size > 1) add("warn", "tracking-domain-mix", "Links go through more than one tracking domain.", [...trackingOrgs]);
  else if (unalignedTracking.length) add("warn", "tracking-domain-unaligned", "Links go through a tracking domain outside the From domain.", unalignedTracking);

  // --- unsubscribe (bulk: broadcasts and sequences) ---
  const lu = one(headers, "list-unsubscribe");
  if (o.stream === "bulk") {
    const lup = one(headers, "list-unsubscribe-post");
    const uris = listUnsubscribeUris(lu);
    if (!lu) add("fail", "list-unsubscribe-missing", "No List-Unsubscribe header (Gmail and Yahoo bulk-sender rule).");
    else if (!uris.some((u) => /^https:\/\//i.test(u))) add("fail", "list-unsubscribe-no-https", "List-Unsubscribe has no HTTPS URI; RFC 8058 one-click needs one.", uris);
    if (lu && (lup ?? "").replace(/\s+/g, "") !== "List-Unsubscribe=One-Click") add("fail", "list-unsubscribe-post-missing", "List-Unsubscribe-Post must be exactly List-Unsubscribe=One-Click (RFC 8058).", lup ?? null);
    const leaky = uris.filter((u) => exposesAddress(u, recipient));
    if (leaky.length) add("fail", "unsubscribe-token-exposes-address", `${leaky.length} List-Unsubscribe URI(s) encode an email address; use an opaque token.`);
    const bodyUnsub = links.filter((l) => UNSUB_TEXT.test(`${l.text} ${l.href}`));
    if (!bodyUnsub.length) add("fail", "body-unsubscribe-missing", "No visible unsubscribe link in the body (Gmail bulk-sender rule).");
    const bodyLeak = bodyUnsub.filter((l) => exposesAddress(l.href, recipient));
    if (bodyLeak.length) add("warn", "body-unsubscribe-exposes-address", `${bodyLeak.length} body unsubscribe link(s) encode an email address.`);
  }

  // --- authentication shape (offline: signatures are not verified) ---
  const sigs = all(headers, "dkim-signature").map(parseDkim);
  const aligned = sigs.filter((s) => fromOrg && orgDomain(s.d, o.orgDomain) === fromOrg);
  if (!sigs.length) add("fail", "dkim-missing", "No DKIM-Signature header. Check a copy captured after signing (a seed delivery).");
  else if (!aligned.length) add("fail", "dkim-unaligned", "No DKIM signature's d= aligns with the From domain.", sigs.map((s) => s.d));
  if (o.stream === "bulk" && lu && aligned.length) {
    const covers = aligned.some((s) => s.h.includes("list-unsubscribe") && s.h.includes("list-unsubscribe-post"));
    if (!covers) add("fail", "dkim-h-missing-unsubscribe", "No aligned DKIM signature lists both List-Unsubscribe and List-Unsubscribe-Post in h= (RFC 8058 section 4).", aligned.map((s) => s.h.join(":")));
  }
  const rp = domainOf(addressOf(one(headers, "return-path") ?? ""));
  if (!rp) add("info", "return-path-absent", "No Return-Path header; use a delivered seed copy to check SPF alignment.");
  else if (orgDomain(rp, o.orgDomain) !== fromOrg) add("warn", "return-path-unaligned", "Return-Path does not align with From, so DMARC rests on DKIM alone.", rp);

  if (o.transactionalDomain && from && o.stream === "bulk" && domainOf(from) === o.transactionalDomain.toLowerCase()) {
    add("warn", "stream-shared-domain", "Bulk mail uses the transactional From domain; keep the streams on separate subdomains.", domainOf(from));
  }

  findings.sort((a, b) => SEV_RANK[b.severity] - SEV_RANK[a.severity]);
  const worst = findings.reduce((m, f) => Math.max(m, SEV_RANK[f.severity]), 0);
  return { tool: "presend-check", verdict: ["pass", "review", "fail"][worst], exitCode: worst, summary, findings };
}

// ---------- CLI ----------

export const USAGE = "presend-check.mjs <message.eml|-> [--assets manifest.json] [--stream bulk|transactional] [--burst] [--allow-host H] [--former-esp-host H] [--org-domain D] [--transactional-domain D] [--image-max-bytes N] [--total-max-bytes N]";

export function parseArgs(argv) {
  const opts = { allowHosts: [], formerEspHosts: [] };
  const files = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => argv[++i] ?? "";
    if (a === "--assets") opts.assetsPath = next();
    else if (a === "--stream") opts.stream = next();
    else if (a === "--burst") opts.burst = true;
    else if (a === "--allow-host") opts.allowHosts.push(next().toLowerCase());
    else if (a === "--former-esp-host") opts.formerEspHosts.push(next().toLowerCase());
    else if (a === "--org-domain") opts.orgDomain = next().toLowerCase();
    else if (a === "--transactional-domain") opts.transactionalDomain = next();
    else if (a === "--image-max-bytes") opts.imageMaxBytes = Number(next());
    else if (a === "--total-max-bytes") opts.totalMaxBytes = Number(next());
    else if (a === "--live") opts.live = true;
    else if (a.startsWith("--")) opts.unknown = a;
    else files.push(a);
  }
  return { opts, files };
}

export function runCli(argv, readInput = (p) => readFileSync(p === "-" ? 0 : p, "utf8")) {
  const { opts, files } = parseArgs(argv);
  const refuse = (message) => ({ tool: "presend-check", verdict: "fail", exitCode: 2, findings: [{ id: "input-error", severity: "fail", message }] });
  if (opts.live) return refuse("presend-check has no live mode. Measure assets yourself (curl -sI on each image URL) and pass them with --assets.");
  if (opts.unknown) return refuse(`Unknown flag ${opts.unknown}. Usage: ${USAGE}`);
  if (opts.stream && !["bulk", "transactional"].includes(opts.stream)) return refuse("--stream must be bulk or transactional.");
  if (files.length !== 1) return refuse(`Usage: ${USAGE}`);
  let raw, assets;
  try { raw = readInput(files[0]); } catch (e) { return refuse(`Cannot read message: ${e.code ?? e.message}`); }
  if (opts.assetsPath) {
    try { assets = JSON.parse(readInput(opts.assetsPath)); } catch (e) { return refuse(`Cannot read asset manifest: ${e.code ?? e.message}`); }
  }
  const { assetsPath, live, unknown, ...rest } = opts;
  return checkMessage(raw, { ...rest, assets });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = runCli(process.argv.slice(2));
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.exitCode);
}
