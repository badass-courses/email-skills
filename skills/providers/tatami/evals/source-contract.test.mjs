import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("Tatami's card points to public evidence, treats placement and coverage as unproved", () => {
  const card = read("../SKILL.md");
  assert.match(card, /only if the operator monitors with Tatami/);
  assert.match(card, /not proof of which folder/);
  assert.match(card, /Events the ESP never forwarded/);
  assert.match(card, /Verify any receiver threshold against its own dated source/);
  const sources = read("../references/sources.md");
  assert.match(sources, /https:\/\/tatamimonitor\.com\//);
  assert.match(sources, /https:\/\/tatamimonitor\.com\/pricing/);
});
