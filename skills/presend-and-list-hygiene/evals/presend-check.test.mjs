import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkMessage, runCli, exposesAddress, leafParts, orgDomain } from "../scripts/presend-check.mjs";

const fx = (n) => fileURLToPath(new URL(`./fixtures/${n}`, import.meta.url));
const read = (n) => readFileSync(fx(n), "utf8");
const assetsPass = JSON.parse(read("assets-pass.json"));
const ids = (r) => r.findings.map((f) => f.id);
const check = (n, o = {}) => checkMessage(read(n), { assets: assetsPass, ...o });

test("clean bulk message passes with exit 0", () => {
  const r = check("pass.eml");
  assert.equal(r.verdict, "pass");
  assert.equal(r.exitCode, 0);
  assert.deepEqual(r.findings, []);
  assert.equal(r.summary.plainText, true);
});

test("HTML over Gmail's clip point fails", () => {
  const r = check("clip.eml");
  assert.equal(r.exitCode, 2);
  assert.ok(ids(r).includes("html-clip"));
  assert.ok(r.summary.htmlBytes >= 102 * 1024);
});

test("near the clip point is a warning, not a failure", () => {
  const r = check("pass.eml", { clipBytes: 2000, nearClipBytes: 500 });
  assert.equal(r.exitCode, 1);
  assert.ok(ids(r).includes("html-near-clip"));
});

test("missing List-Unsubscribe fails for bulk", () => {
  assert.deepEqual(ids(check("no-list-unsubscribe.eml")), ["list-unsubscribe-missing"]);
});

test("missing List-Unsubscribe-Post fails (RFC 8058)", () => {
  assert.deepEqual(ids(check("no-one-click.eml")), ["list-unsubscribe-post-missing"]);
});

test("unsubscribe URI encoding the recipient (base64) fails; body link leak warns", () => {
  const r = check("leaky-token.eml");
  assert.equal(r.exitCode, 2);
  assert.ok(ids(r).includes("unsubscribe-token-exposes-address"));
  assert.ok(ids(r).includes("body-unsubscribe-exposes-address"));
});

test("DKIM h= not covering both unsubscribe headers fails", () => {
  assert.deepEqual(ids(check("dkim-h-missing.eml")), ["dkim-h-missing-unsubscribe"]);
});

test("DKIM d= not aligned with From fails", () => {
  assert.deepEqual(ids(check("dkim-unaligned.eml")), ["dkim-unaligned"]);
});

test("unparseable From fails", () => {
  assert.ok(ids(check("no-from.eml")).includes("from-unparseable"));
});

test("hotlinked former-ESP image, heavy assets, wrong content-type, tracking mix, pixel in burst", () => {
  const r = checkMessage(read("hotlink-burst.eml"), {
    assets: JSON.parse(read("assets-heavy.json")),
    burst: true,
    formerEspHosts: ["cdn.example.org"],
  });
  assert.equal(r.exitCode, 2);
  for (const id of ["img-former-esp-cdn", "img-third-party-host", "img-over-budget", "img-wrong-content-type", "assets-total-over-budget", "tracking-domain-mix", "open-pixel-in-burst", "no-plain-text", "img-missing-alt", "return-path-unaligned"]) {
    assert.ok(ids(r).includes(id), `expected ${id}`);
  }
});

test("open pixel outside a burst is info only", () => {
  const r = checkMessage(read("hotlink-burst.eml"), { assets: JSON.parse(read("assets-heavy.json")), formerEspHosts: ["cdn.example.org"] });
  assert.equal(r.findings.find((f) => f.id === "open-pixel").severity, "info");
});

test("allow-listed image host is not third-party", () => {
  const r = checkMessage(read("hotlink-burst.eml"), { assets: JSON.parse(read("assets-heavy.json")), allowHosts: ["images.example.net", "cdn.example.org"] });
  assert.ok(!r.findings.some((f) => f.id === "img-third-party-host"));
});

test("ambiguous: no asset manifest means review, not pass", () => {
  const r = checkMessage(read("pass.eml"));
  assert.equal(r.verdict, "review");
  assert.deepEqual(ids(r), ["assets-not-measured"]);
});

test("transactional stream skips the bulk unsubscribe rules", () => {
  const r = check("no-list-unsubscribe.eml", { stream: "transactional" });
  assert.equal(r.exitCode, 0);
});

test("bulk on the transactional domain warns", () => {
  const r = check("pass.eml", { transactionalDomain: "news.example.com" });
  assert.deepEqual(ids(r), ["stream-shared-domain"]);
});

test("exposesAddress: opaque tokens and the mailto mailbox are fine", () => {
  assert.equal(exposesAddress("https://news.example.com/u/7f3c9a1e5b2d4c6f8a0b", "reader@example.net"), false);
  assert.equal(exposesAddress("mailto:unsubscribe@news.example.com?subject=u-7f3c", "reader@example.net"), false);
  assert.equal(exposesAddress("mailto:unsubscribe@news.example.com?subject=reader@example.net", "reader@example.net"), true);
  assert.equal(exposesAddress("https://news.example.com/u?e=reader%40example.net", undefined), true);
  const b64json = Buffer.from('{"email":"someone@example.org"}').toString("base64url");
  assert.equal(exposesAddress(`https://news.example.com/u/${b64json}`, undefined), true);
});

test("quoted-printable HTML is decoded before measuring", () => {
  const html = leafParts(read("pass.eml")).find((p) => p.type === "text/html");
  assert.ok(html.text.includes('width="600"'));
});

test("org domain heuristic and override", () => {
  assert.equal(orgDomain("a.b.example.com"), "example.com");
  assert.equal(orgDomain("news.example.co.example", "example.co.example"), "example.co.example");
});

test("boundary: --live is refused and nothing is fetched", () => {
  const r = runCli([fx("pass.eml"), "--live"]);
  assert.equal(r.exitCode, 2);
  assert.equal(r.findings[0].id, "input-error");
});

test("boundary: output never echoes the recipient address", () => {
  const out = JSON.stringify(check("leaky-token.eml"));
  assert.ok(!out.includes("reader@example.net"));
  assert.ok(!out.includes("cmVhZGVyQGV4YW1wbGUubmV0"));
});

test("CLI exit codes match the verdict", () => {
  const script = fileURLToPath(new URL("../scripts/presend-check.mjs", import.meta.url));
  const run = (...a) => spawnSync(process.execPath, [script, ...a], { encoding: "utf8" });
  assert.equal(run(fx("pass.eml"), "--assets", fx("assets-pass.json")).status, 0);
  assert.equal(run(fx("pass.eml")).status, 1);
  assert.equal(run(fx("clip.eml"), "--assets", fx("assets-pass.json")).status, 2);
  const missing = run(fx("does-not-exist.eml"));
  assert.equal(missing.status, 2);
  assert.equal(JSON.parse(missing.stdout).findings[0].id, "input-error");
});
