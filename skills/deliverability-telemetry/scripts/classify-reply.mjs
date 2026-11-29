#!/usr/bin/env node
// Classify SMTP reply lines (bounce and deferral reasons) into classes.
// Input: one reply per line, from a file argument or stdin. Output: JSON.
// Exit: 0 all lines classified, 1 some lines fell to "unknown", 2 bad input.
// Codes per RFC 5321 (basic) and RFC 3463 / RFC 7372 (enhanced). Offline only.
import { readFileSync } from "node:fs";

export const CLASSES = [
  "accepted",
  "auth_failure",
  "block_reputation",
  "policy_content",
  "rate_limit_greylist",
  "mailbox_full",
  "bad_recipient",
  "network_transient",
  "unknown",
];

// Strip what varies per message so identical reasons group together.
export function normalizeReason(line) {
  return String(line)
    .replace(/https?:\/\/([^/\s]+)\S*/gi, (_, host) => `<url:${host}>`)
    .replace(/[A-Za-z0-9._%+=-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "<addr>")
    .replace(/\[?\b\d{1,3}(?:\.\d{1,3}){3}\b\]?/g, "<ip>")
    .replace(/\[?\b[0-9a-f]{1,4}(?::[0-9a-f]{0,4}){2,7}\b\]?/gi, "<ip>")
    .replace(/\b(?=[0-9a-z_-]*\d)(?=[0-9a-z_-]*[a-z])[0-9a-z_-]{10,}\b/gi, "<id>")
    .replace(/\b[0-9a-f]{8,}\b/gi, "<id>")
    .replace(/\b\d{5,}\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function parseCodes(line) {
  const s = String(line).trim();
  const basic = s.match(/^(?:[a-z ;:-]*?)([245]\d\d)(?=[\s-]|$)/i)?.[1] ?? null;
  const enhanced = s.match(/\b([245])\.(\d{1,3})\.(\d{1,3})\b/);
  return {
    basic: basic ? Number(basic) : null,
    enhanced: enhanced ? `${enhanced[1]}.${enhanced[2]}.${enhanced[3]}` : null,
  };
}

// Ordered: the first matching rule wins. Text beats code because receivers
// overload one code (5.7.1 carries reputation blocks, content blocks and relay
// refusals alike). Rules matched on code alone report confidence "code".
const RULES = [
  { cls: "auth_failure", id: "enh-auth", enh: /^[45]\.7\.(2[0-7]|515)$/ },
  { cls: "auth_failure", id: "text-auth", re: /\b(dmarc|spf|dkim)\b.*\b(fail\w*|policy|reject\w*|not pass|alignment)\b|unauthenticated|not authenticated|authentication (is )?required|sender authentication/ },
  { cls: "rate_limit_greylist", id: "text-greylist", re: /grey ?list|gray ?list/ },
  { cls: "block_reputation", id: "text-reputation", re: /reputation|blocklist|blacklist|block list|spamhaus|barracuda|spamcop|\brbl\b|\bdnsbl\b|listed (at|on|in)\b|poor sender|unusual rate of unsolicited|user complaints|\btss?0[1-4]\b|blocked (using|by|because)|banned sending|sender (is )?blocked/ },
  { cls: "policy_content", id: "text-content", re: /spam|content|suspicious|phish|malware|virus|url.*(block|reject)|polic(y|ies) reasons|due to (local )?policy|unsolicited|attachment/ },
  { cls: "mailbox_full", id: "text-full", re: /mailbox (is )?full|over ?quota|quota exceeded|exceeded.*(storage|quota)|insufficient (system )?storage|out of storage/ },
  { cls: "mailbox_full", id: "enh-full", enh: /^[45]\.2\.2$/ },
  { cls: "rate_limit_greylist", id: "text-rate", re: /rate limit|rate.?limited|too many (messages|connections|recipients)|throttl|temporarily deferred|deferred due|try again later|please retry|slow down|exceeded.*(rate|limit)|receiving mail at a rate|resources temporarily/ },
  { cls: "rate_limit_greylist", id: "enh-rate", enh: /^4\.7\.(0|1|28)$/ },
  { cls: "bad_recipient", id: "text-recipient", re: /user unknown|unknown user|no such (user|mailbox|recipient)|does not exist|doesn't exist|invalid (recipient|mailbox|address)|recipient (address )?rejected|address rejected|mailbox unavailable|mailbox (is )?disabled|account (is |has been )?(disabled|inactive|suspended)|unrouteable|no mailbox/ },
  { cls: "bad_recipient", id: "enh-recipient", enh: /^5\.1\.([0-6]|10)$|^5\.2\.1$/ },
  { cls: "network_transient", id: "text-network", re: /timed? ?out|connection (refused|reset|closed|lost)|could not connect|no route|network (is )?unreachable|host (not found|unreachable)|dns (lookup|resolution) fail|temporary (dns|lookup) failure|tls (handshake|negotiation) failed|delivery time expired|message expired/ },
  { cls: "network_transient", id: "enh-network", enh: /^4\.4\.\d+$|^5\.4\.7$/ },
  { cls: "policy_content", id: "enh-content", enh: /^[45]\.6\.\d+$|^5\.7\.1$/ },
  { cls: "block_reputation", id: "enh-security", enh: /^[45]\.7\.\d+$/ },
  { cls: "network_transient", id: "enh-system", enh: /^4\.3\.\d+$/ },
];

export function classifyReply(line) {
  const raw = String(line).trim();
  const { basic, enhanced } = parseCodes(raw);
  const text = raw.toLowerCase();
  const normalized = normalizeReason(raw);
  const leading = basic ?? (enhanced ? Number(enhanced[0]) * 100 : null);
  let cls = "unknown";
  let rule = "none";
  let confidence = "none";

  if (leading !== null && leading >= 200 && leading < 300) {
    cls = "accepted";
    rule = "code-2xx";
    confidence = "code";
  } else {
    for (const r of RULES) {
      if ((r.re && r.re.test(text)) || (r.enh && enhanced && r.enh.test(enhanced))) {
        cls = r.cls;
        rule = r.id;
        confidence = r.re ? "text" : "code";
        break;
      }
    }
  }

  // Hardness follows the reply code, not the class: a 4xx is retried by the
  // sending MTA, a 5xx is final for this attempt (RFC 5321 section 4.2.1).
  let hardness = "unknown";
  if (cls === "accepted") hardness = "none";
  else if (leading !== null && leading >= 500) hardness = "hard";
  else if (leading !== null && leading >= 400) hardness = "soft";

  return {
    class: cls,
    hardness,
    basic,
    enhanced,
    rule,
    confidence,
    // Only a hard bad-recipient reply justifies suppressing the address on first sight.
    // A 5xx "mailbox full" or a block says nothing final about the person.
    suppress_on_first: hardness === "hard" && cls === "bad_recipient",
    signature: `${cls}|${enhanced ?? basic ?? "-"}|${normalized.slice(0, 120)}`,
    normalized,
  };
}

export function classifyLines(lines) {
  const results = lines.map(String).filter((l) => l.trim()).map((line) => ({ line: line.trim(), ...classifyReply(line) }));
  const counts = Object.fromEntries(CLASSES.map((c) => [c, 0]));
  for (const r of results) counts[r.class]++;
  return { results, counts, unknown: counts.unknown };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  let input;
  try {
    input = file && file !== "-" ? readFileSync(file, "utf8") : readFileSync(0, "utf8");
  } catch (e) {
    console.log(JSON.stringify({ error: `cannot read input: ${e.message}`, next: "pass a file of reply lines or pipe them on stdin" }));
    process.exit(2);
  }
  const out = classifyLines(input.split("\n"));
  if (out.results.length === 0) {
    console.log(JSON.stringify({ error: "no reply lines in input", next: "one SMTP reply per line" }));
    process.exit(2);
  }
  console.log(JSON.stringify(out, null, 2));
  process.exit(out.unknown ? 1 : 0);
}
