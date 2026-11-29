import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { normalize, mergeRows } from "../../../esp-migration/scripts/normalize-suppressions.mjs";
import { toPostshibaImport, IMPORT_BATCH_MAX } from "../scripts/format-suppressions.mjs";

const fx = (file) => fileURLToPath(new URL(`../../../esp-migration/evals/fixtures/suppressions/${file}`, import.meta.url));
const input = (file) => ({ label: file, text: readFileSync(fx(file), "utf8") });
const script = fileURLToPath(new URL("../scripts/format-suppressions.mjs", import.meta.url));

test("PostShiba import bodies: one reason per body, tenant_id when given", () => {
  const res = normalize([input("resend-suppressions.json"), input("resend-contacts.json")]);
  const bodies = toPostshibaImport(res.records, "tenant-a");
  assert.deepEqual(bodies.map((b) => b.reason), ["spamreport", "unsubscribe", "manual"]);
  for (const b of bodies) {
    assert.equal(b.tenant_id, "tenant-a");
    assert.ok(["bounce", "spamreport", "unsubscribe", "manual"].includes(b.reason));
  }
  assert.equal(toPostshibaImport(res.records)[0].tenant_id, undefined);
});

test("boundary: import bodies split at exactly 10,000 addresses", () => {
  const rows = Array.from({ length: IMPORT_BATCH_MAX + 1 }, (_, i) => ({ address: `u${i}@example.com`, reason: "bounce", at: null, provenance: { export: "suppression-csv" } }));
  const bodies = toPostshibaImport(mergeRows(rows));
  assert.deepEqual(bodies.map((b) => b.emails.length), [IMPORT_BATCH_MAX, 1]);
});

test("CLI turns neutral JSONL into PostShiba bodies; a bad row emits nothing", () => {
  const { records } = normalize([input("resend-contacts.json")]);
  const jsonl = records.map((row) => JSON.stringify(row)).join("\n");
  const good = spawnSync(process.execPath, [script, "--tenant-id", "tenant-a"], { input: jsonl, encoding: "utf8" });
  assert.equal(good.status, 0, good.stderr);
  assert.deepEqual(JSON.parse(good.stdout.trim()), { emails: ["ada@example.com", "margaret@example.net"], reason: "unsubscribe", tenant_id: "tenant-a" });
  for (const row of ['{"address":"ada@example.com","reason":"unknown"}', '{"address":"invalid","reason":"bounce"}', '{']) {
    const bad = spawnSync(process.execPath, [script], { input: jsonl + "\n" + row, encoding: "utf8" });
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, "");
  }
});
