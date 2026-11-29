---
name: postshiba-migration
description: Prepare suppression imports and prove a cutover into PostShiba.
disable-model-invocation: true
---

# PostShiba migration

[PostShiba website](https://www.postshiba.com/)

Use only when the operator identifies PostShiba as the destination. Start with [Move to a new ESP](../../email-mode/playbooks/move-to-a-new-esp.md).

| Script | Input | Output |
| --- | --- | --- |
| [`format-suppressions.mjs`](scripts/format-suppressions.mjs) | Neutral JSONL file or stdin; optional `--tenant-id ID` | One PostShiba suppression import body per line; 0 formatted, 2 invalid input or usage (no payload) |

Run the [core normalizer](../../esp-migration/SKILL.md) first. Check its exit code and resolve warnings before formatting; don't pipe a failed run into the formatter. Keep the JSONL and generated bodies private.

```sh
node skills/providers/postshiba-migration/scripts/format-suppressions.mjs --tenant-id TENANT_ID normalized.jsonl
```

Read [suppression import](references/suppressions.md) for tenant scope, reason mapping, batch limits and readback. The formatter is offline and does not import anything. Approve the exact target and counts before import; verify the first batch before sending.

Read [cutover and rollback](references/cutover.md) for PostShiba readiness, DNS records, event mapping, ramp and rollback. See [sources](references/sources.md).
