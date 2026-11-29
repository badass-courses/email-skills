// Offline evals for scripts/audit-dns.mjs. No test takes the --live path.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { Resolver } from "node:dns/promises";
import {
  audit, main, makeMapResolver, auditSpf, auditDmarc, auditDkim, auditBimi, auditMtaSts, auditTlsRpt,
  decodeDkimKey, parseSpf, treeWalkNames, orgDomain, parseMtaStsPolicy, exitCode,
} from "../scripts/audit-dns.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fixture = (n) => JSON.parse(readFileSync(join(here, "fixtures", n), "utf8"));
const codes = (findings) => findings.map((x) => x.code);
const run = (input) => audit(input, makeMapResolver(input.records));
const keys = fixture("pass.json").records;
const RSA2048 = keys["tx2026._domainkey.auth.example.com"].TXT[0].slice(1).join("");
const ED25519 = keys["ed2026._domainkey.news.example.com"].TXT[0].split("p=")[1];
const RSA1024 = fixture("legacy.json").records["esp1._domainkey.example.org"].TXT[0].split("p=")[1];

// ---------- fixtures end to end ----------

test("pass fixture: separated streams at p=reject exit 0 with only info", async () => {
  const r = await run(fixture("pass.json"));
  assert.equal(r.exit, 0);
  assert.deepEqual(r.counts, { fail: 0, warn: 0, info: r.findings.length });
  assert.equal(r.facts.spfLookups["bounce.news.example.com"], 1);
  assert.ok(codes(r.findings).includes("dkim-ed25519"));
  assert.match(r.findings.find((x) => x.name === "bulk2026._domainkey.news.example.com").evidence, /RSA 2048 bits \(via CNAME/);
});

test("legacy fixture: p=none, no rua, pct, 1024-bit key, shared domain, tracking on root exit 1", async () => {
  const r = await run(fixture("legacy.json"));
  assert.equal(r.exit, 1);
  const c = codes(r.findings);
  for (const code of ["dmarc-p-none", "dmarc-no-rua", "dmarc-obsolete-tag", "dkim-key-1024", "separation-shared-domain", "tracking-on-root", "postmaster-unverified"]) assert.ok(c.includes(code), code);
  assert.equal(c.filter((x) => x === "dkim-key-1024").length, 1, "a selector shared by two streams is reported once");
  assert.equal(r.findings[0].code, "dmarc-p-none", "ranked: the policy gap leads");
  assert.match(r.findings.find((x) => x.code === "dmarc-p-none").fix, /collect rua.*align.*quarantine.*reject/);
});

test("broken fixture: duplicate SPF and DMARC, 11 lookups, 512-bit key exit 2", async () => {
  const r = await run(fixture("broken.json"));
  assert.equal(r.exit, 2);
  const c = codes(r.findings);
  for (const code of ["dmarc-multiple", "dmarc-missing", "spf-multiple", "spf-too-many-lookups", "dkim-key-short"]) assert.ok(c.includes(code), code);
  assert.match(r.findings.find((x) => x.code === "spf-too-many-lookups").evidence, /^11 /);
  assert.ok(r.findings.every((x, i, a) => i === 0 || ["fail", "warn", "info"].indexOf(a[i - 1].severity) <= ["fail", "warn", "info"].indexOf(x.severity)), "sorted by severity");
  assert.ok(!c.includes("spf-unaligned"), "no alignment verdict when no DMARC record applies");
});

test("ambiguous: uncaptured include and selector give lower bounds, never a guessed pass", async () => {
  const r = await run(fixture("partial-capture.json"));
  assert.equal(r.exit, 1);
  const lb = r.findings.find((x) => x.code === "spf-lookups-unknown");
  assert.match(lb.evidence, /at least 2 lookups; not captured: _spf\.uncaptured\.example\.net/);
  assert.equal(r.facts.spfLookups["example.com"], null);
  assert.ok(r.findings.some((x) => x.code === "dns-unknown" && x.name === "s1._domainkey.example.com"));
  assert.ok(!codes(r.findings).includes("mx-absent"), "an uncaptured MX is not read as no MX");
});

// ---------- SPF ----------

const spf = (records, name = "example.com", opts) => auditSpf(name, makeMapResolver(records), opts);

test("spf: lookups are counted through nested includes and redirect", async () => {
  const r = await spf({
    "example.com": { TXT: ["v=spf1 mx a include:one.example.net redirect=two.example.net"] },
    "one.example.net": { TXT: ["v=spf1 include:three.example.net ~all"] },
    "three.example.net": { TXT: ["v=spf1 ip4:192.0.2.1 -all"] },
    "two.example.net": { TXT: ["v=spf1 exists:%{i}.allow.example.net -all"] },
  });
  assert.equal(r.lookups, 6); // mx, a, include, include, redirect, exists
  assert.ok(codes(r.findings).includes("spf-macro"));
});

test("spf: 9 or 10 lookups warn near the limit", async () => {
  const recs = { "example.com": { TXT: [`v=spf1 ${Array.from({ length: 9 }, (_, i) => `include:s${i}.example.net`).join(" ")} -all`] } };
  for (let i = 0; i < 9; i++) recs[`s${i}.example.net`] = { TXT: ["v=spf1 ip4:198.51.100.1 -all"] };
  const r = await spf(recs);
  assert.ok(codes(r.findings).includes("spf-lookups-near-limit"));
  assert.equal(exitCode(r.findings), 1);
});

test("spf: void lookups past two fail", async () => {
  const r = await spf({
    "example.com": { TXT: ["v=spf1 a:gone1.example.com a:gone2.example.com mx:gone3.example.com ~all"] },
    "gone1.example.com": null, "gone2.example.com": null, "gone3.example.com": {},
  });
  assert.ok(codes(r.findings).includes("spf-void-lookups"));
});

test("spf: include of a name with no SPF record is a failure", async () => {
  const r = await spf({ "example.com": { TXT: ["v=spf1 include:old.example.net ~all"] }, "old.example.net": null });
  assert.ok(codes(r.findings).includes("spf-include-missing"));
});

test("spf: include loop is caught", async () => {
  const r = await spf({ "example.com": { TXT: ["v=spf1 include:a.example.net ~all"] }, "a.example.net": { TXT: ["v=spf1 include:example.com ~all"] } });
  assert.ok(codes(r.findings).includes("spf-loop"));
});

test("spf: ptr, +all, ?all, missing all, bad ip4, redirect next to all", async () => {
  assert.ok(codes((await spf({ "example.com": { TXT: ["v=spf1 ptr ~all"] } })).findings).includes("spf-ptr"));
  assert.ok(codes((await spf({ "example.com": { TXT: ["v=spf1 +all"] } })).findings).includes("spf-pass-all"));
  assert.ok(codes((await spf({ "example.com": { TXT: ["v=spf1 ip4:192.0.2.1 ?all"] } })).findings).includes("spf-neutral-all"));
  assert.ok(codes((await spf({ "example.com": { TXT: ["v=spf1 ip4:192.0.2.1"] } })).findings).includes("spf-no-all"));
  assert.ok(codes((await spf({ "example.com": { TXT: ["v=spf1 ip4:192.0.2 -all"] } })).findings).includes("spf-syntax"));
  assert.ok(codes((await spf({ "example.com": { TXT: ["v=spf1 redirect=x.example.net -all"] } })).findings).includes("spf-redirect-ignored"));
});

test("spf: ip6 with prefix parses; unknown term is a syntax error", () => {
  assert.deepEqual(parseSpf("v=spf1 ip6:2001:db8::/32 -all").errors, []);
  assert.equal(parseSpf("v=spf1 ip6:2001:db8::/32 -all").mechanisms[0].cidr, "32");
  assert.equal(parseSpf("v=spf1 inlcude:example.net -all").errors.length, 1);
});

test("spf: missing on a return-path fails, on a non-sending root warns", async () => {
  assert.equal((await spf({ "bounce.example.com": {} }, "bounce.example.com")).findings[0].severity, "fail");
  assert.equal((await spf({ "example.com": {} }, "example.com", { required: false })).findings[0].severity, "warn");
});

test("spf: return-path outside the From organization is unaligned", async () => {
  const r = await run({
    domain: "example.com", returnPath: "bounces.example.net",
    records: {
      "_dmarc.example.com": { TXT: ["v=DMARC1; p=reject; rua=mailto:d@example.com"] },
      "bounces.example.net": { TXT: ["v=spf1 ip4:192.0.2.0/24 -all"] },
      "example.com": { TXT: ["v=spf1 -all"] },
    },
  });
  assert.ok(codes(r.findings).includes("spf-unaligned"));
});

// ---------- DMARC ----------

const dmarc = (txt, extra = {}, domain = "example.com", opts) => auditDmarc(domain, makeMapResolver({ [`_dmarc.${domain}`]: { TXT: [txt] }, ...extra }), opts);

test("dmarc: obsolete pct, rf, ri are flagged under RFC 9989", async () => {
  const r = await dmarc("v=DMARC1; p=quarantine; pct=25; rf=afrf; ri=3600; rua=mailto:d@example.com");
  assert.equal(codes(r.findings).filter((c) => c === "dmarc-obsolete-tag").length, 3);
  assert.match(r.findings.find((x) => x.evidence === "pct=25").fix, /full policy/);
});

test("dmarc: wrong-case version and invalid p are failures", async () => {
  assert.ok(codes((await dmarc("v=dmarc1; p=reject")).findings).includes("dmarc-invalid"));
  assert.ok(codes((await dmarc("v=DMARC1; p=block; rua=mailto:d@example.com")).findings).includes("dmarc-invalid"));
});

test("dmarc: missing p without rua fails; with rua warns", async () => {
  assert.equal((await dmarc("v=DMARC1; adkim=s")).findings.find((x) => x.code === "dmarc-p-missing").severity, "fail");
  assert.equal((await dmarc("v=DMARC1; rua=mailto:d@example.com")).findings.find((x) => x.code === "dmarc-p-missing").severity, "warn");
});

test("dmarc: sp weaker than p warns; np suggestion appears when np is not reject", async () => {
  const r = await dmarc("v=DMARC1; p=reject; sp=none; rua=mailto:d@example.com");
  assert.ok(codes(r.findings).includes("dmarc-sp-weaker"));
  assert.ok(codes(r.findings).includes("dmarc-np"));
  assert.ok(!codes((await dmarc("v=DMARC1; p=reject; np=reject; rua=mailto:d@example.com")).findings).includes("dmarc-np"));
});

test("dmarc: external rua needs _report._dmarc authorization", async () => {
  const txt = "v=DMARC1; p=reject; np=reject; rua=mailto:reports@reports.example.net";
  const unauth = await dmarc(txt, { "example.com._report._dmarc.reports.example.net": {} });
  assert.ok(codes(unauth.findings).includes("dmarc-rua-unauthorized"));
  const auth = await dmarc(txt, { "example.com._report._dmarc.reports.example.net": { TXT: ["v=DMARC1;"] } });
  assert.ok(!codes(auth.findings).includes("dmarc-rua-unauthorized"));
  const unknown = await dmarc(txt);
  assert.ok(codes(unknown.findings).includes("dmarc-rua-unverified"), "uncaptured authorization is a note, not a verdict");
});

test("dmarc: tree walk replaces the PSL; subdomain inherits sp from the organizational record", async () => {
  assert.deepEqual(treeWalkNames("a.mail.example.com"), ["a.mail.example.com", "mail.example.com", "example.com", "com"]);
  assert.deepEqual(treeWalkNames("a.b.c.d.e.f.g.h.i.j.mail.example.com"), [
    "a.b.c.d.e.f.g.h.i.j.mail.example.com", "g.h.i.j.mail.example.com", "h.i.j.mail.example.com",
    "i.j.mail.example.com", "j.mail.example.com", "mail.example.com", "example.com", "com",
  ]);
  const look = makeMapResolver({ "_dmarc.example.com": { TXT: ["v=DMARC1; p=reject; sp=quarantine; rua=mailto:d@example.com"] }, "_dmarc.news.example.com": null, "_dmarc.com": null });
  const r = await auditDmarc("news.example.com", look, { isOrg: false });
  assert.equal(r.policy.applied, "quarantine");
  assert.ok(codes(r.findings).includes("dmarc-inherited"));
  assert.equal(await orgDomain("bounce.news.example.com", look), "example.com");
});

test("dmarc: psd=n makes a delegated subtree its own organizational domain", async () => {
  const look = makeMapResolver({ "_dmarc.example.com": { TXT: ["v=DMARC1; p=reject"] }, "_dmarc.dept.example.com": { TXT: ["v=DMARC1; p=none; psd=n"] } });
  assert.equal(await orgDomain("mail.dept.example.com", look), "dept.example.com");
});

// ---------- DKIM ----------

const dkim = (txt, sel = "s1") => auditDkim("example.com", [sel], makeMapResolver({ [`${sel}._domainkey.example.com`]: txt === null ? null : { TXT: [txt] } }));

test("dkim: decode RSA modulus bits and Ed25519", () => {
  assert.equal(decodeDkimKey("rsa", RSA2048).bits, 2048);
  assert.equal(decodeDkimKey("rsa", RSA1024).bits, 1024);
  assert.equal(decodeDkimKey("ed25519", ED25519).type, "ed25519");
  assert.ok(decodeDkimKey("rsa", "not*base64").error);
  assert.ok(decodeDkimKey("rsa", "AAAA").error);
});

test("dkim: revoked, testing, sha1-only, bad version, missing selector", async () => {
  assert.ok(codes(await dkim("v=DKIM1; k=rsa; p=")).includes("dkim-revoked"));
  assert.ok(codes(await dkim(`v=DKIM1; t=y; p=${RSA2048}`)).includes("dkim-testing"));
  assert.ok(codes(await dkim(`v=DKIM1; h=sha1; p=${RSA2048}`)).includes("dkim-sha1-only"));
  assert.ok(codes(await dkim(`v=DKIM2; p=${RSA2048}`)).includes("dkim-key-invalid"));
  assert.ok(codes(await dkim(null)).includes("dkim-selector-missing"));
});

test("dkim: without selectors the audit says it cannot list them", async () => {
  const r = await auditDkim("example.com", [], makeMapResolver({}));
  assert.equal(r[0].code, "dkim-selectors-unknown");
  assert.match(r[0].fix, /cannot list selectors/);
});

// ---------- BIMI, MTA-STS, TLS-RPT ----------

test("bimi: needs https SVG and DMARC enforcement", async () => {
  const look = makeMapResolver({ "default._bimi.example.com": { TXT: ["v=BIMI1; l=http://example.com/logo.png"] } });
  const r = await auditBimi("example.com", look, { applied: "none", testing: false });
  assert.ok(codes(r).includes("bimi-invalid"));
  assert.ok(codes(r).includes("bimi-dmarc-not-enforced"));
});

test("mta-sts: policy file parse and MX coverage", async () => {
  assert.deepEqual(parseMtaStsPolicy("version: STSv1\nmode: enforce\nmx: *.example.net\nmax_age: 86400\n").errors, []);
  assert.ok(parseMtaStsPolicy("version: STSv1\nmode: strict\nmax_age: 99999999\n").errors.length >= 2);
  const look = makeMapResolver({ "_mta-sts.example.com": { TXT: ["v=STSv1; id=2026a"] } });
  const r = await auditMtaSts("example.com", look, "version: STSv1\nmode: enforce\nmx: mx1.example.com\nmax_age: 86400\n", ["mx1.example.com", "mx2.example.com"]);
  assert.deepEqual(codes(r), ["mta-sts-mx-mismatch"]);
  const bad = await auditMtaSts("example.com", makeMapResolver({ "_mta-sts.example.com": { TXT: ["v=STSv1; id=has-dash"] } }), null, []);
  assert.ok(codes(bad).includes("mta-sts-invalid"));
});

test("tls-rpt: absent warns when MTA-STS is on; bad rua fails", async () => {
  assert.equal((await auditTlsRpt("example.com", makeMapResolver({ "_smtp._tls.example.com": null }), true))[0].severity, "warn");
  assert.equal((await auditTlsRpt("example.com", makeMapResolver({ "_smtp._tls.example.com": { TXT: ["v=TLSRPTv1; rua=ftp://x"] } }), false))[0].code, "tls-rpt-invalid");
});

// ---------- separation ----------

test("separation: tracking on a transactional stream and CNAME at the apex", async () => {
  const records = {
    "example.com": { CNAME: "site.host.example.net." },
    "_dmarc.example.com": { TXT: ["v=DMARC1; p=reject; np=reject; rua=mailto:d@example.com"] },
    "links.example.com": { CNAME: "click.esp.example.net." },
  };
  const r = await audit({ domain: "example.com", streams: [{ kind: "transactional", from: "auth.example.com", trackingHost: "links.example.com" }, { kind: "bulk", from: "news.example.com" }] }, makeMapResolver(records));
  const c = codes(r.findings);
  assert.ok(c.includes("cname-at-apex"));
  assert.ok(c.includes("tracking-on-root"));
  assert.ok(c.includes("tracking-on-transactional"));
});

// ---------- CLI and the network boundary ----------

test("boundary: no input and no --live refuses without touching DNS", async () => {
  const calls = [];
  for (const m of ["resolveTxt", "resolveMx", "resolveCname", "resolve4", "resolve6"]) mock.method(Resolver.prototype, m, async () => { calls.push(m); throw new Error("network used"); });
  try {
    const r = await main([]);
    assert.equal(r.code, 2);
    assert.match(r.stderr, /only with --live/);
    const ok = await main([join(here, "fixtures", "legacy.json")]);
    assert.equal(ok.code, 1);
    assert.equal(JSON.parse(ok.stdout).domain, "example.org");
    assert.deepEqual(calls, [], "the offline path never calls the resolver");
  } finally { mock.restoreAll(); }
});

test("cli: stdin input, exit codes, bad flags", async () => {
  const input = readFileSync(join(here, "fixtures", "broken.json"), "utf8");
  assert.equal((await main(["-"], { stdin: () => input })).code, 2);
  assert.equal((await main([join(here, "fixtures", "pass.json")])).code, 0);
  assert.equal((await main(["--live"])).code, 2);
  assert.equal((await main(["--bogus"])).code, 2);
  assert.equal((await main(["-"], { stdin: () => "{not json" })).code, 2);
  assert.equal((await main(["x.json", "--live", "example.com"])).code, 2);
});
