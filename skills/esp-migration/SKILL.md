---
name: esp-migration
description: Plan a move to a new ESP and normalize full suppression exports.
disable-model-invocation: true
---

# ESP migration

| Script | Input | Answer |
| --- | --- | --- |
| [`plan.mjs`](scripts/plan.mjs) | [Migration inventory JSON](references/inventory.md) or stdin | Ordered steps, blockers, approvals and rollback; 0 clear, 1 warnings, 2 blockers or unreadable input |
| [`normalize-suppressions.mjs`](scripts/normalize-suppressions.mjs) | [Full suppression exports](references/suppressions.md) | Neutral JSONL, one record per address; 0 clean, 1 warnings, 2 usage or classification failure (no payload) |

Read [cutover and rollback](references/cutover-and-rollback.md) and [sources](references/sources.md). For destination-specific import formats and readiness checks, use your provider's card if one exists. These tools do not authorize writes or sends; get approval of the exact action before changing live state.

**Playbooks:** [Move to a new ESP](../email-mode/playbooks/move-to-a-new-esp.md), [List import and hygiene](../email-mode/playbooks/list-import-and-hygiene.md).
