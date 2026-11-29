---
name: postshiba-ops
description: Read PostShiba sender readiness and look up generic provider behavior.
disable-model-invocation: true
---

# postshiba-ops

| Script | Input | Answer |
| --- | --- | --- |
| [`doctor-read.mjs`](scripts/doctor-read.mjs) | `postshiba doctor --json` capture or stdin | Redacted team-level checks and gaps |
| [`readiness.mjs`](scripts/readiness.mjs) | [Sender inventory JSON](references/readiness.md) or stdin | Separate provider, caller, recipient, webhook and post-check verdicts |

Both readers exit 0 for pass, 1 for warnings or unknowns, 2 for failure or invalid input. Use [provider truths](references/provider-truths.md), [CLI and MCP tooling](references/agent-tooling.md), [warm-up and pools](references/warmup-and-pools.md) and [sources](references/sources.md). A tenant-to-tenant move is out of scope here; see the [move endpoint facts](references/provider-truths.md#moving-a-domain-between-tenants).

These tools do not authorize writes or sends; get approval of the exact action before changing live state.

**Playbooks:** [Deliverability incident](../email-mode/playbooks/deliverability-incident.md), [ESP migration](../email-mode/playbooks/esp-migration.md), [Launch send](../email-mode/playbooks/launch-send.md), [Warmup](../email-mode/playbooks/warmup.md), [New sending domain](../email-mode/playbooks/new-sending-domain.md), [List import and hygiene](../email-mode/playbooks/list-import-and-hygiene.md).
