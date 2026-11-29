import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const cases = read("triggers.jsonl").trim().split("\n").map(JSON.parse);
const books = readdirSync(new URL("../playbooks/", import.meta.url))
  .filter((name) => name.endsWith(".md")).map((name) => name.slice(0, -3));
const router = read("../SKILL.md");

test("routing fixtures cover the router's playbooks and mark out-of-scope work", () => {
  const exercised = new Set();
  for (const { prompt, expect, playbook, owner } of cases) {
    if (expect === "trigger") {
      assert.ok(books.includes(playbook), `Missing route for: ${prompt}`);
      assert.ok(router.includes(`](playbooks/${playbook}.md)`), `Route not indexed: ${playbook}`);
      exercised.add(playbook);
    } else {
      assert.equal(expect, "skip", prompt);
      assert.ok(owner, prompt);
      assert.equal(playbook, undefined, prompt);
    }
  }
  assert.deepEqual([...exercised].sort(), books.sort());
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
