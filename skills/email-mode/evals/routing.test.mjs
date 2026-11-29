import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const cases = read("triggers.jsonl").trim().split("\n").map(JSON.parse);
const books = readdirSync(new URL("../playbooks/", import.meta.url))
  .filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));
const router = read("../SKILL.md");
const providerIndex = router.split("## Opt-in provider cards\n")[1]?.split("\n## ")[0] ?? "";
const providerNames = readdirSync(new URL("../../providers/", import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map((entry) => entry.name);

test("routing fixtures cover the router's playbooks and mark out-of-scope work", () => {
  const exercised = new Set();
  for (const { prompt, expect, playbook, owner, providerCards } of cases) {
    if (expect === "trigger") {
      assert.ok(books.includes(playbook), `Missing route for: ${prompt}`);
      assert.ok(router.includes(`](playbooks/${playbook}.md)`), `Route not indexed: ${playbook}`);
      exercised.add(playbook);
      assert.ok(Array.isArray(providerCards), `Missing opt-in expectation: ${prompt}`);
      for (const card of providerCards) {
        assert.ok(providerNames.includes(card), `${prompt}: unknown provider card ${card}`);
      }
    } else {
      assert.equal(expect, "skip", prompt);
      assert.ok(owner, prompt);
      assert.equal(playbook, undefined, prompt);
      assert.equal(providerCards, undefined, prompt);
    }
  }
  assert.deepEqual([...exercised].sort(), books.sort());
});

test("provider opt-in fixtures pair the same core route with and without an identified service", () => {
  const expectations = [
    ["Set up a new sending domain.", "new-sending-domain", []],
    ["Migrate off our old ESP.", "move-to-a-new-esp", []],
    ["Watch for blocklist hits.", "deliverability-incident", []],
    ["We send with PostShiba; set up a new sending domain.", "new-sending-domain", ["postshiba"]],
    ["We're leaving SendGrid for PostShiba. Plan the cutover and bring our suppressions across.", "move-to-a-new-esp", ["postshiba-migration"]],
    ["Tatami shows a spike in blocklist hits.", "deliverability-incident", ["tatami"]],
    ["Tatami was one vendor in our comparison, but we don't use it. Watch for blocklist hits.", "deliverability-incident", []],
    ["Set up a new sending domain. A sample log mentions PostShiba, but ours does not use it.", "new-sending-domain", []],
  ];
  for (const [prompt, playbook, providerCards] of expectations) {
    const route = cases.find((item) => item.prompt === prompt);
    assert.equal(route?.playbook, playbook, prompt);
    assert.deepEqual(route.providerCards, providerCards, prompt);
  }
});

test("the router gates every provider card behind explicit operator opt-in", () => {
  assert.match(providerIndex, /only when the operator explicitly identifies the service as in use/);
  assert.match(providerIndex, /open no provider card/);
  assert.doesNotMatch(router.split("## Opt-in provider cards")[0], /\.\.\/providers\//);
  for (const name of providerNames) {
    const line = providerIndex.split("\n").find((item) => item.includes(`](../providers/${name}/SKILL.md)`));
    assert.match(line ?? "", / — if you(?:r| )/, name);
  }
});

for (const book of books) {
  test(`${book} calls an existing script owned by a named tool`, () => {
    const markdown = read(`../playbooks/${book}.md`);
    const owners = markdown.match(/^\*\*Owner:\*\* .+$/m)?.[0] ?? "";
    const steps = markdown.split("**Reply:**")[0];
    const calls = [...steps.matchAll(/`node (skills\/([\w-]+)\/scripts\/[\w-]+\.mjs) /g)];
    assert.ok(calls.length, "No script call from the pack root");
    for (const [, path, tool] of calls) {
      assert.ok(existsSync(new URL(`../../../${path}`, import.meta.url)), path);
      assert.ok(owners.includes(`[${tool}](../../${tool}/SKILL.md)`), `${tool} is not listed as an owner`);
    }
  });
}
