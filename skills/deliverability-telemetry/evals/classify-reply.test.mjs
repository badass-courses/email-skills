import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { classifyReply, classifyLines, normalizeReason } from "../scripts/classify-reply.mjs";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const script = here("../scripts/classify-reply.mjs");
const fixture = here("fixtures/replies.txt");

test("every fixture reply lands in its expected class", () => {
  const expected = [
    ["accepted", "none"],
    ["bad_recipient", "hard"],
    ["bad_recipient", "hard"],
    ["mailbox_full", "soft"],
    ["mailbox_full", "hard"],
    ["auth_failure", "hard"],
    ["auth_failure", "hard"],
    ["block_reputation", "soft"],
    ["block_reputation", "soft"],
    ["block_reputation", "hard"],
    ["policy_content", "hard"],
    ["policy_content", "hard"],
    ["rate_limit_greylist", "soft"],
    ["rate_limit_greylist", "soft"],
    ["network_transient", "soft"],
    ["bad_recipient", "hard"],
  ];
  const { results, unknown } = classifyLines(readFileSync(fixture, "utf8").split("\n"));
  assert.equal(unknown, 0);
  assert.deepEqual(results.map((r) => [r.class, r.hardness]), expected);
});

test("only a hard bad-recipient reply suppresses on first sight", () => {
  assert.equal(classifyReply("550 5.1.1 User unknown").suppress_on_first, true);
  assert.equal(classifyReply("552 5.2.2 Mailbox full").suppress_on_first, false);
  assert.equal(classifyReply("550 5.7.1 Client host blocked using a blocklist").suppress_on_first, false);
});

test("normalization strips addresses, IPs and ids so reasons group", () => {
  const a = classifyReply("550 5.1.1 <one@example.net>: Recipient address rejected from [192.0.2.1] id a1b2c3d4e5f6g7");
  const b = classifyReply("550 5.1.1 <two@example.org>: Recipient address rejected from [198.51.100.9] id z9y8x7w6v5u4t3");
  assert.equal(a.signature, b.signature);
  assert.doesNotMatch(normalizeReason("from 2001:db8::25 to x@example.com"), /2001|example\.com/);
});

test("ambiguous: a bare 5.7.1 with no telling text is classed by code and says so", () => {
  const r = classifyReply("550 5.7.1 Delivery not authorized, message refused");
  assert.equal(r.class, "policy_content");
  assert.equal(r.confidence, "code");
});

test("unreadable lines stay unknown, and the CLI exits 1 for them", () => {
  const r = classifyReply("something went wrong");
  assert.equal(r.class, "unknown");
  assert.equal(r.hardness, "unknown");
  const run = spawnSync(process.execPath, [script], { input: "something went wrong\n250 OK\n" });
  assert.equal(run.status, 1);
});

test("CLI: fixture exits 0; empty input exits 2", () => {
  assert.equal(spawnSync(process.execPath, [script, fixture]).status, 0);
  assert.equal(spawnSync(process.execPath, [script], { input: "\n\n" }).status, 2);
});
