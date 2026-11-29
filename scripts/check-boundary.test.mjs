import { test } from "node:test";
import assert from "node:assert/strict";
import { scanText } from "./check-boundary.mjs";

test("documentation domains and IPs pass", () => {
  assert.deepEqual(scanText("From: news@example.com via 192.0.2.10 and 2001:db8::1"), []);
});

test("real-looking address, IP, token and money are flagged", () => {
  const rules = scanText([
    "reply to someone@realcorp.io",
    "sent from 44.12.9.1",
    "key ghp_abcdefghijklmnopqrstuvwxyz0123",
    "revenue was $12,400",
  ].join("\n")).map((h) => h.rule);
  assert.deepEqual(rules, ["email-address", "ipv4", "token-shape", "money"]);
});

test("private denylist terms are flagged without echoing the term", () => {
  const hits = scanText("Launch for Acmeco next week", ["acmeco"]);
  assert.equal(hits.length, 1);
  assert.equal(hits[0].text, "(private term)");
});

test("RFC section numbers are not IPv4 hits", () => {
  assert.deepEqual(scanText("See RFC 9989 § 3.6.2.2 and section 4.1.2.3"), []);
});

test("template placeholders are not money or bearer hits", () => {
  assert.deepEqual(scanText("Authorization: Bearer ${API_KEY} and ${VALUE}"), []);
});
