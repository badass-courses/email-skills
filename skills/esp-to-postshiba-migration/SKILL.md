---
name: esp-to-postshiba-migration
description: Plan an ESP move into PostShiba and normalize full suppression exports.
disable-model-invocation: true
---

# esp-to-postshiba-migration

| Script | Input | Answer |
| --- | --- | --- |
| [`plan.mjs`](scripts/plan.mjs) | [Migration inventory JSON](references/inventory.md) or stdin | Ordered steps, blockers, approvals and rollback; 0 clear, 1 warnings, 2 blockers or unreadable input |
| [`normalize-suppressions.mjs`](scripts/normalize-suppressions.mjs) | [Full suppression exports](references/suppressions.md), optional `--format postshiba --tenant-id ID` | Normalized JSONL or import bodies; 0 clean, 1 warnings, 2 usage or classification failure (no payload) |

See [cutover and rollback](references/cutover-and-rollback.md), [sources](references/sources.md) and the [PostShiba domain-move facts](../postshiba-ops/references/provider-truths.md#moving-a-domain-between-tenants) for the separate, out-of-scope case of a tenant-to-tenant move.

These tools do not authorize writes or sends; get approval of the exact action before changing live state.

**Playbooks:** [ESP migration](../email-mode/playbooks/esp-migration.md), [List import and hygiene](../email-mode/playbooks/list-import-and-hygiene.md).
