#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROUTER = "email-mode";
const PRINCIPLE = "principle-";
const PROVIDERS = "providers";
const MIN_CASES = 8;

export function parseFrontmatter(text) {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
  if (!m) return null;
  const out = Object.create(null);
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z_-]+):\s*(.*)$/);
    if (kv) out[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

function links(text) {
  return [...text.matchAll(/\[([^\]\n]+)\]\(([^)#\s]+)(?:#[^)]*)?\)/g)]
    .map(([, label, target]) => ({ label, target }));
}

function checkLinks(path, text, problems, label) {
  for (const { target } of links(text)) {
    if (!/^[a-z]+:/i.test(target) && !existsSync(resolve(dirname(path), target))) {
      problems.push(`${label}: broken link ${target}`);
    }
  }
}

function subdirectories(dir) {
  return existsSync(dir) ? readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory()).map((d) => d.name) : [];
}

function providerNames(dir) {
  return subdirectories(join(dir, PROVIDERS));
}

function section(text, heading) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf(`## ${heading}`);
  if (start === -1) return "";
  const end = lines.findIndex((line, i) => i > start && /^#{1,2} /.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end).join("\n");
}

function lintTriggers(evals, problems) {
  const trig = join(evals, "triggers.jsonl");
  if (!existsSync(trig)) {
    problems.push(`${ROUTER}: no evals/triggers.jsonl`);
    return;
  }
  const prompts = new Set();
  const counts = { trigger: 0, skip: 0 };
  readFileSync(trig, "utf8").split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    const at = `${ROUTER}: triggers.jsonl:${i + 1}`;
    let c;
    try { c = JSON.parse(line); } catch { problems.push(`${at} not JSON`); return; }
    if (!c || typeof c !== "object" || Array.isArray(c)) {
      problems.push(`${at} must be an object`);
      return;
    }
    if (typeof c.prompt !== "string" || !c.prompt.trim()) problems.push(`${at} no prompt`);
    else if (prompts.has(c.prompt.trim())) problems.push(`${at} duplicate prompt`);
    else prompts.add(c.prompt.trim());
    if (typeof c.why !== "string" || !c.why.trim()) problems.push(`${at} no why`);
    if (c.expect === "trigger") counts.trigger++;
    else if (c.expect === "skip") {
      counts.skip++;
      if (typeof c.owner !== "string" || !c.owner.trim()) problems.push(`${at} skip without owner`);
    } else problems.push(`${at} expect must be trigger|skip`);
  });
  for (const [kind, n] of Object.entries(counts)) {
    if (n < MIN_CASES) problems.push(`${ROUTER}: ${n} ${kind} cases, need ${MIN_CASES}`);
  }
}

export function lintSkill(dir) {
  const name = basename(dir);
  const isRouter = name === ROUTER && basename(dirname(dir)) !== PROVIDERS;
  const problems = [];
  const skillPath = join(dir, "SKILL.md");
  if (!existsSync(skillPath)) return [`${name}: missing SKILL.md`];
  const text = readFileSync(skillPath, "utf8");
  const fm = parseFrontmatter(text);
  if (!fm) problems.push(`${name}: no frontmatter`);
  else {
    if (fm.name !== name) problems.push(`${name}: frontmatter name "${fm.name}" != directory`);
    if (!fm.description || fm.description.length < 40) problems.push(`${name}: description missing or too short`);
    if (isRouter && fm["disable-model-invocation"] !== undefined) {
      problems.push(`${name}: router must remain model-invocable (omit disable-model-invocation)`);
    } else if (!isRouter && fm["disable-model-invocation"] !== "true") {
      problems.push(`${name}: must set disable-model-invocation: true`);
    }
  }
  const lines = text.split("\n").length;
  if (lines > 200) problems.push(`${name}: SKILL.md is ${lines} lines; move detail to references/`);
  checkLinks(skillPath, text, problems, name);

  const evals = join(dir, "evals");
  if (basename(dirname(dir)) === PROVIDERS || !name.startsWith(PRINCIPLE)) {
    const tests = existsSync(evals) ? readdirSync(evals, { recursive: true }) : [];
    if (!tests.some((f) => f.endsWith(".test.mjs"))) problems.push(`${name}: no evals/*.test.mjs`);
  }
  if (isRouter) lintTriggers(evals, problems);
  return problems;
}

function field(text, name) {
  return text.match(new RegExp(`^\\*\\*${name}:\\*\\*[^\\S\\r\\n]*(.*)$`, "m"));
}

function skillRefs(line, allowed, label, problems) {
  const names = new Set();
  for (const item of line.split(",")) {
    const [link] = links(item);
    if (!link || item.trim() !== `[${link.label}](${link.target})` ||
        !allowed.has(link.label) || link.target !== `../../${link.label}/SKILL.md`) {
      problems.push(`${label}: invalid skill reference ${item.trim()}`);
    } else if (names.has(link.label)) problems.push(`${label}: repeated reference ${link.label}`);
    else names.add(link.label);
  }
  return names;
}

export function lintPlaybooks(dir, skillNames) {
  const problems = [];
  const router = join(dir, ROUTER, "SKILL.md");
  if (!existsSync(router)) return [`${ROUTER}: missing router`];
  const routerText = readFileSync(router, "utf8");
  const index = new Set(links(section(routerText, "Principles")).map(({ target }) => target));
  const listed = new Set(links(section(routerText, "Playbooks")).map(({ target }) => target));
  const providerLinks = new Set(links(section(routerText, "Opt-in provider cards")).map(({ target }) => target));
  for (const name of providerNames(dir)) {
    if (!providerLinks.has(`../${PROVIDERS}/${name}/SKILL.md`)) {
      problems.push(`${PROVIDERS}/${name}: missing from router Opt-in provider cards`);
    }
  }
  const principles = new Set(skillNames.filter((n) => n.startsWith(PRINCIPLE) && existsSync(join(dir, n, "SKILL.md"))));
  const tools = new Set(skillNames.filter((n) => n !== ROUTER && !n.startsWith(PRINCIPLE) && existsSync(join(dir, n, "SKILL.md"))));
  const usedPrinciples = new Set();
  const usedOwners = new Set();
  const folder = join(dir, ROUTER, "playbooks");
  const books = existsSync(folder) ? readdirSync(folder, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.endsWith(".md")).map((d) => d.name) : [];
  if (!books.length) problems.push(`${ROUTER}: no playbooks/*.md`);
  for (const book of books) {
    const path = join(folder, book);
    const text = readFileSync(path, "utf8");
    const label = `playbooks/${book}`;
    if (!listed.has(label)) problems.push(`${label}: missing from router Playbooks list`);
    checkLinks(path, text, problems, label);
    for (const line of text.split(/\r?\n/)) {
      const providerLink = links(line).some(({ target }) => !/^[a-z]+:/i.test(target) &&
        relative(dir, resolve(dirname(path), target)).startsWith(`${PROVIDERS}${sep}`));
      if (providerLink && !/^(?:- )?If you use [^:,.]+[:,]\s/.test(line)) {
        problems.push(`${label}: link to provider cards only on a separate "If you use …" line`);
      }
    }
    const owner = field(text, "Owner");
    const principle = field(text, "Principles");
    const reply = field(text, "Reply");
    if (!owner?.[1].trim()) problems.push(`${label}: missing Owner line`);
    else for (const n of skillRefs(owner[1], tools, `${label} Owner`, problems)) usedOwners.add(n);
    let applied = new Set();
    if (!principle?.[1].trim()) problems.push(`${label}: missing Principles line`);
    else applied = skillRefs(principle[1], principles, `${label} Principles`, problems);
    for (const n of applied) usedPrinciples.add(n);

    const steps = [...text.slice(0, reply?.index ?? text.length).matchAll(/^(\d+)\.\s+\S.*$/gm)];
    if (!steps.length || steps.some((m, i) => Number(m[1]) !== i + 1)) {
      problems.push(`${label}: needs numbered steps starting at 1 before Reply`);
    }
    const replyText = reply ? text.slice(reply.index + "**Reply:**".length).trim() : "";
    if (!replyText) problems.push(`${label}: missing Reply section`);
    else {
      const cited = new Set(replyText.match(/\bprinciple-[a-z0-9]+(?:-[a-z0-9]+)*\b/g) ?? []);
      for (const n of applied) if (!cited.has(n)) problems.push(`${label}: Reply does not name ${n}`);
      for (const n of cited) if (!applied.has(n)) problems.push(`${label}: Reply names undeclared ${n}`);
    }
  }
  for (const n of principles) {
    if (!index.has(`../${n}/SKILL.md`)) problems.push(`${n}: missing from router Principles index`);
    if (!usedPrinciples.has(n)) problems.push(`${n}: not used in any playbook`);
  }
  for (const n of tools) if (!usedOwners.has(n)) problems.push(`${n}: not an Owner of any playbook`);
  return problems;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = join(root, "skills");
  const names = subdirectories(dir).filter((n) => n !== PROVIDERS);
  const paths = [...names, ...providerNames(dir).map((n) => `${PROVIDERS}/${n}`)];
  const only = process.argv.slice(2);
  const picked = only.length ? paths.filter((n) => only.includes(n)) : paths;
  const problems = only.filter((n) => !paths.includes(n)).map((n) => `${n}: unknown skill`);
  problems.push(...picked.flatMap((n) => lintSkill(join(dir, n))));
  if (!only.length || only.includes(ROUTER)) problems.push(...lintPlaybooks(dir, names));
  for (const p of problems) console.log(`✗ ${p}`);
  console.log(problems.length ? `${problems.length} problem(s) in ${picked.length} skill(s)` : `✓ ${picked.length} skill(s) clean`);
  process.exitCode = problems.length ? 2 : 0;
}
