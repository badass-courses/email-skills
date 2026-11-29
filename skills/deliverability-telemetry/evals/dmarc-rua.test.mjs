import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gzipSync, deflateRawSync, crc32 } from "node:zlib";
import { parseReport, analyze, unwrap, inCidr, MAX_XML_BYTES } from "../scripts/dmarc-rua.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const script = here("../scripts/dmarc-rua.mjs");
const fx = (n) => here(`fixtures/${n}`);
const load = (n) => parseReport(readFileSync(fx(n), "utf8"));
const known = JSON.parse(readFileSync(fx("known-senders.json"), "utf8"));
const run = (...args) => spawnSync(process.execPath, [script, ...args]);

// Build a one-entry zip in memory so the fixture set stays plain text.
function zipOf(name, data, method = 8) {
  const body = method === 8 ? deflateRawSync(data) : data;
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(method, 8);
  local.writeUInt32LE(crc32(data), 14); local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(n.length, 26);
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6); cd.writeUInt16LE(method, 10);
  cd.writeUInt32LE(crc32(data), 16); cd.writeUInt32LE(body.length, 20); cd.writeUInt32LE(data.length, 24);
  cd.writeUInt16LE(n.length, 28); cd.writeUInt32LE(0, 42);
  const cdOff = local.length + n.length + body.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + n.length, 12); eocd.writeUInt32LE(cdOff, 16);
  return Buffer.concat([local, n, body, cd, n, eocd]);
}

test("parses RFC 7489 and RFC 9990 reports alike", () => {
  const a = load("rua-a.xml");
  const b = load("rua-b.xml");
  assert.equal(a.namespace, null);
  assert.equal(b.namespace, "urn:ietf:params:xml:ns:dmarc-2.0");
  assert.equal(b.policy.np, "none");
  assert.equal(a.records.length, 2);
  assert.deepEqual(a.records[1].overrides, ["mailing_list"]);
  assert.equal(b.records[1].source_ip, "2001:db8::25");
});

test("pass: two reporters over 14+ days, every source aligned, reads ready", () => {
  const out = analyze([load("rua-a.xml"), load("rua-b.xml")], known);
  assert.equal(out.verdict, "ready");
  assert.equal(out.exit, 0);
  assert.equal(out.coverage.messages, 2450);
  assert.ok(out.sources.every((s) => s.category === "aligned"));
});

test("failure: a known sender failing alignment is not ready, with a fix hint", () => {
  const out = analyze([load("rua-a.xml"), load("rua-b.xml"), load("rua-yours-failing.xml")], known);
  assert.equal(out.verdict, "not_ready");
  assert.equal(out.exit, 2);
  const crm = out.sources.find((s) => s.source_ip === "198.51.100.20");
  assert.equal(crm.category, "yours_failing");
  assert.equal(crm.identified_by, "known_ip");
  assert.match(crm.hint, /crm\.example\.org/);
});

test("failure without a known list: partial aligned pass still marks the source as yours", () => {
  const out = analyze([load("rua-a.xml"), load("rua-b.xml"), load("rua-yours-failing.xml")]);
  assert.equal(out.verdict, "not_ready");
  assert.equal(out.sources.find((s) => s.source_ip === "198.51.100.21").identified_by, "aligned_pass");
  assert.equal(out.sources.find((s) => s.source_ip === "198.51.100.20").category, "unidentified_failing");
});

test("ambiguous: an unidentified failing source asks for review, not a verdict", () => {
  const out = analyze([load("rua-a.xml"), load("rua-b.xml"), load("rua-unidentified.xml")], known);
  assert.equal(out.verdict, "review");
  assert.equal(out.exit, 1);
  assert.equal(out.sources.find((s) => s.source_ip === "203.0.113.67").category, "noise");
});

test("too little data reads unknown, never ready", () => {
  const out = analyze([load("rua-a.xml")], known);
  assert.equal(out.verdict, "unknown");
  assert.equal(out.exit, 1);
});

test("unwraps gzip and zip (stored and deflate) offline", () => {
  const xml = readFileSync(fx("rua-b.xml"));
  assert.equal(unwrap(gzipSync(xml)), xml.toString());
  assert.equal(unwrap(zipOf("report.xml", xml)), xml.toString());
  assert.equal(unwrap(zipOf("report.xml", xml, 0)), xml.toString());
  assert.throws(() => unwrap(zipOf("readme.txt", xml)), /no XML/);
});

test("boundary: a decompression bomb is refused at the 16 MB ceiling", () => {
  const big = Buffer.alloc(MAX_XML_BYTES + 1024, 0x20);
  assert.throws(() => unwrap(gzipSync(big)), /buffer|length|larger/i);
});

test("boundary: there is no live mode, and non-reports exit 2", () => {
  const live = run("--live", fx("rua-a.xml"));
  assert.equal(live.status, 2);
  assert.match(String(live.stdout), /no live mode/);
  assert.equal(run(fx("rua-garbage.txt")).status, 2);
  assert.equal(run().status, 2);
});

test("CLI exit codes follow the verdict", () => {
  assert.equal(run(fx("rua-a.xml"), fx("rua-b.xml")).status, 0);
  assert.equal(run("--known", fx("known-senders.json"), fx("rua-a.xml"), fx("rua-yours-failing.xml")).status, 2);
});

test("CIDR matching covers IPv4 and IPv6 documentation ranges", () => {
  assert.ok(inCidr("192.0.2.10", "192.0.2.0/28"));
  assert.ok(!inCidr("192.0.2.77", "192.0.2.0/28"));
  assert.ok(inCidr("2001:db8::25", "2001:db8::/32"));
  assert.ok(!inCidr("192.0.2.10", "2001:db8::/32"));
});
