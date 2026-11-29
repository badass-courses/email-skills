import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { lintPlaybooks, lintSkill } from "./lint-skills.mjs";

const names = ["email-mode", "principle-first", "tool-card"];
const skill = (name, manual = true) => `---\nname: ${name}\ndescription: A description long enough to satisfy the linter.\n${manual ? "disable-model-invocation: true\n" : ""}---\n`;
const bookPath = "email-mode/playbooks/example.md";
const book = `# Example

**Owner:** [tool-card](../../tool-card/SKILL.md)
**Principles:** [principle-first](../../principle-first/SKILL.md)

1. Run the check.

**Reply:** Cite principle-first if it changed the decision.
`;
const triggerRows = Array.from({ length: 8 }, (_, i) => ({ prompt: `trigger ${i}`, expect: "trigger", why: "in scope" }));
const skips = Array.from({ length: 8 }, (_, i) => ({ prompt: `skip ${i}`, expect: "skip", owner: "none", why: "out of scope" }));
const triggersPath = "email-mode/evals/triggers.jsonl";
const jsonl = (rows) => rows.map((c) => JSON.stringify(c)).join("\n");

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "email-mode-lint-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const put = (path, content) => {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content);
  };
  for (const n of names) put(`${n}/SKILL.md`, skill(n, n !== "email-mode"));
  const routerPath = "email-mode/SKILL.md";
  put(routerPath, skill("email-mode", false) + "\n## Principles\n- [first](../principle-first/SKILL.md)\n\n## Playbooks\n- [example](playbooks/example.md)\n");
  put("tool-card/evals/tool.test.mjs", "");
  put("email-mode/evals/router.test.mjs", "");
  put(triggersPath, jsonl([...triggerRows, ...skips]));
  put(bookPath, book);
  return {
    put,
    checkSkill: (name) => lintSkill(join(root, name)),
    checkBooks: () => lintPlaybooks(root, names),
    updateRouter: (fn) => put(routerPath, fn(readFileSync(join(root, routerPath), "utf8"))),
  };
}

test("only the router needs trigger fixtures; manual leaves lint clean", (t) => {
  const f = fixture(t);
  for (const name of names) assert.deepEqual(f.checkSkill(name), []);
  assert.deepEqual(f.checkBooks(), []);
});

test("provider cards are manual and must live in the router's opt-in index", (t) => {
  const f = fixture(t);
  const provider = "providers/example-sender";
  f.put(`${provider}/SKILL.md`, skill("example-sender", false));
  f.put(`${provider}/evals/card.test.mjs`, "");
  assert.match(f.checkSkill(provider).join("\n"), /must set disable-model-invocation: true/);
  f.put(`${provider}/SKILL.md`, skill("example-sender"));
  assert.deepEqual(f.checkSkill(provider), []);
  const link = `[Example Sender](../${provider}/SKILL.md)`;
  f.updateRouter((text) => `${text}- ${link}\n`);
  assert.match(f.checkBooks().join("\n"), /missing from router Opt-in provider cards/);
  f.updateRouter((text) => `${text}\n## Opt-in provider cards\n- ${link} — if you use Example Sender.\n`);
  assert.deepEqual(f.checkBooks(), []);
});

test("a playbook can link a provider card only on a separate opt-in line", (t) => {
  const f = fixture(t);
  const provider = "providers/example-sender";
  f.put(`${provider}/SKILL.md`, skill("example-sender"));
  f.updateRouter((text) => `${text}\n## Opt-in provider cards\n- [Example Sender](../${provider}/SKILL.md)\n`);
  const link = `[the card](../../${provider}/../example-sender/SKILL.md)`;
  f.put(bookPath, book.replace("Run the check.", `Run the check and read ${link}.`));
  assert.match(f.checkBooks().join("\n"), /separate "If you use/);
  f.put(bookPath, book.replace("\n**Reply:**", `\nIf you use Example Sender, read ${link}.\n\n**Reply:**`));
  assert.deepEqual(f.checkBooks(), []);
});

test("only the router is model-invocable", (t) => {
  const f = fixture(t);
  f.put("tool-card/SKILL.md", skill("tool-card", false));
  f.put("email-mode/SKILL.md", skill("email-mode"));
  assert.match(f.checkSkill("tool-card").join("\n"), /must set disable-model-invocation: true/);
  assert.match(f.checkSkill("email-mode").join("\n"), /router must remain model-invocable/);
});

test("router requires its triggers file and validates counts, ownership and malformed rows", (t) => {
  const f = fixture(t);
  f.put(triggersPath, jsonl([...triggerRows.slice(1), ...skips.slice(1), null]) + "\nnot json");
  let errors = f.checkSkill("email-mode").join("\n");
  assert.match(errors, /7 trigger cases, need 8/);
  assert.match(errors, /7 skip cases, need 8/);
  assert.match(errors, /must be an object/);
  assert.match(errors, /not JSON/);
  f.put(triggersPath, jsonl([...triggerRows, { ...skips[0], owner: " " }, ...skips.slice(1)]));
  errors = f.checkSkill("email-mode").join("\n");
  assert.match(errors, /skip without owner/);
});

test("playbook requires Owner, Principles, numbered steps and Reply", (t) => {
  const f = fixture(t);
  f.put(bookPath, "# Example\n");
  const errors = f.checkBooks().join("\n");
  for (const rule of [/missing Owner/, /missing Principles/, /needs numbered steps/, /missing Reply/]) assert.match(errors, rule);
});

test("a principle in a Reply must match the declared set, not a prefix", (t) => {
  const f = fixture(t);
  f.put(bookPath, book.replace("Cite principle-first", "Cite principle-first-other"));
  const errors = f.checkBooks().join("\n");
  assert.match(errors, /Reply does not name principle-first/);
  assert.match(errors, /Reply names undeclared principle-first-other/);
});

test("invalid leaves do not satisfy principle usage or tool ownership", (t) => {
  const f = fixture(t);
  f.put(bookPath, book.replaceAll("principle-first", "principle-missing").replaceAll("tool-card", "email-mode"));
  const errors = f.checkBooks().join("\n");
  assert.match(errors, /Principles: invalid skill reference/);
  assert.match(errors, /Owner: invalid skill reference/);
  assert.match(errors, /principle-first: not used in any playbook/);
  assert.match(errors, /tool-card: not an Owner of any playbook/);
});

test("links only count as index entries in the router's matching sections", (t) => {
  const f = fixture(t);
  f.updateRouter((s) => s.replace("## Principles", "## Other").replace("## Playbooks", "## Elsewhere"));
  const errors = f.checkBooks().join("\n");
  assert.match(errors, /missing from router Principles index/);
  assert.match(errors, /missing from router Playbooks list/);
});
