#!/usr/bin/env node
// Format verified normalized JSONL as PostShiba import bodies. Never calls the API.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { normalizeAddress } from "../../../esp-migration/scripts/normalize-suppressions.mjs";

export const IMPORT_BATCH_MAX = 10_000;
const IMPORT_REASON = new Map([
  ["spamreport", "spamreport"],
  ["unsubscribe", "unsubscribe"],
  ["bounce", "bounce"],
  ["manual", "manual"],
]);

export function toPostshibaImport(records, tenantId) {
  const byReason = new Map([...IMPORT_REASON.values()].map((reason) => [reason, []]));
  for (const [i, record] of records.entries()) {
    const reason = IMPORT_REASON.get(record?.reason);
    const address = normalizeAddress(record?.address);
    if (!reason || !address || address !== record.address) {
      throw new Error(`Invalid normalized record ${i + 1}: expected a canonical address and known suppression reason`);
    }
    byReason.get(reason).push(address);
  }
  const bodies = [];
  for (const [reason, emails] of byReason) {
    for (let i = 0; i < emails.length; i += IMPORT_BATCH_MAX) {
      const body = { emails: emails.slice(i, i + IMPORT_BATCH_MAX), reason };
      if (tenantId) body.tenant_id = tenantId;
      bodies.push(body);
    }
  }
  return bodies;
}

function main(args) {
  const usage = "usage: format-suppressions.mjs [--tenant-id ID] [normalized.jsonl] (defaults to stdin)";
  if (args.length === 1 && ["--help", "-h"].includes(args[0])) {
    console.error(usage);
    return 0;
  }
  let tenantId, file;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--tenant-id" && tenantId === undefined && args[i + 1] && !args[i + 1].startsWith("-")) {
      tenantId = args[++i];
    } else if (!file && !args[i].startsWith("-")) {
      file = args[i];
    } else {
      console.error(usage);
      return 2;
    }
  }
  try {
    const records = readFileSync(file ?? 0, "utf8").split(/\r?\n/).filter((line) => line.trim()).map((line, i) => {
      try { return JSON.parse(line); }
      catch { throw new Error(`Invalid JSON in normalized record ${i + 1}`); }
    });
    for (const body of toPostshibaImport(records, tenantId)) console.log(JSON.stringify(body));
    return 0;
  } catch (error) {
    console.error(error.message);
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  process.exitCode = main(process.argv.slice(2));
}
