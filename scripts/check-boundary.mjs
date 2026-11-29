#!/usr/bin/env node
// Refuse deployment-specific material in shipped files. Harm guarded: leaking a
// client's names, recipients, IPs, secrets or money into a pack others install.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
// Directories a private dev checkout may hold that never ship with the pack.
const SKIP_DIRS = new Set([".git", ".brain", ".pi", "node_modules", "briefs"]);
const TEXT = /\.(md|mjs|js|ts|json|jsonl|txt|xml|eml|html|yaml|yml|csv|zone)$/;

const SAFE_EMAIL_DOMAIN = /(^|\.)(example\.(com|net|org)|example|test|invalid|localhost)$/i;
const SAFE_IPV4 = [/^192\.0\.2\./, /^198\.51\.100\./, /^203\.0\.113\./, /^127\./, /^0\.0\.0\.0$/, /^10\./, /^192\.168\./, /^172\.(1[6-9]|2\d|3[01])\./, /^255\./];

const RULES = [
  { id: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: "token-shape", re: /\b(sk_live_[A-Za-z0-9]{8,}|ss_sk_[A-Za-z0-9]{8,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|re_[A-Za-z0-9]{20,})\b/ },
  { id: "bearer-literal", re: /Bearer\s+(?!\$\{|<|\$[A-Z_])[A-Za-z0-9._-]{20,}/ },
  { id: "money", re: /(?<![\w$])\$\s?\d[\d,]*(\.\d+)?\s?(k|m|K|M)?\b(?!\{)/ },
  { id: "tailnet", re: /\b[a-z0-9-]+\.ts\.net\b|\btail[0-9a-f]{5}\b/ },
];

export function scanText(text, extraTerms = []) {
  const hits = [];
  text.split("\n").forEach((line, i) => {
    for (const r of RULES) if (r.re.test(line)) hits.push({ line: i + 1, rule: r.id, text: line.trim().slice(0, 160) });
    for (const m of line.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g)) {
      if (!SAFE_EMAIL_DOMAIN.test(m[1])) hits.push({ line: i + 1, rule: "email-address", text: m[0] });
    }
    for (const m of line.matchAll(/(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?![\d.])/g)) {
      const ip = m[1];
      if (ip.split(".").some((o) => Number(o) > 255)) continue;
      // RFC section numbers such as "§ 3.6.2.2" or "section 4.1.2.3" are not addresses.
      if (/(§|\bsections?)\s*$/i.test(line.slice(0, m.index))) continue;
      if (!SAFE_IPV4.some((re) => re.test(ip))) hits.push({ line: i + 1, rule: "ipv4", text: ip });
    }
    const lower = line.toLowerCase();
    for (const term of extraTerms) if (term && lower.includes(term)) hits.push({ line: i + 1, rule: "denylist", text: "(private term)" });
  });
  return hits;
}

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (TEXT.test(entry)) yield p;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const denyPath = process.env.EMAIL_SKILLS_DENYLIST;
  const extra = denyPath && existsSync(denyPath)
    ? readFileSync(denyPath, "utf8").split("\n").map((s) => s.trim().toLowerCase()).filter((s) => s && !s.startsWith("#"))
    : [];
  let total = 0;
  for (const file of walk(root)) {
    if (file.endsWith("check-boundary.mjs") || file.endsWith("check-boundary.test.mjs")) continue;
    for (const h of scanText(readFileSync(file, "utf8"), extra)) {
      total++;
      console.log(`✗ ${relative(root, file)}:${h.line} [${h.rule}] ${h.text}`);
    }
  }
  console.log(total ? `${total} boundary hit(s)` : `✓ boundary clean${extra.length ? ` (+${extra.length} private terms)` : " (no private denylist set)"}`);
  process.exit(total ? 2 : 0);
}
