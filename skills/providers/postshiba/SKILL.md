---
name: postshiba
description: Read PostShiba sender readiness and look up generic provider behavior.
disable-model-invocation: true
---

# PostShiba

[PostShiba website](https://www.postshiba.com/)

| Script | Input | Answer |
| --- | --- | --- |
| [`doctor-read.mjs`](scripts/doctor-read.mjs) | `postshiba doctor --json` capture or stdin | Redacted team-level checks and gaps |
| [`readiness.mjs`](scripts/readiness.mjs) | [Sender inventory JSON](references/readiness.md) or stdin | Separate provider, caller, recipient, webhook and post-check verdicts |

Both readers exit 0 for pass, 1 for warnings or unknowns, 2 for failure or invalid input. Use [provider truths](references/provider-truths.md), [CLI and MCP tooling](references/agent-tooling.md), [warm-up and pools](references/warmup-and-pools.md) and [sources](references/sources.md). A tenant-to-tenant move is out of scope here; see the [move endpoint facts](references/provider-truths.md#moving-a-domain-between-tenants).

These tools do not authorize writes or sends; get approval of the exact action before changing live state.

## Use with the core playbook

- Sender setup or refusal: identify the deployed team, tenant, cluster and type, From domain, send path, credential scope and expected webhook. Use approved credential tooling to capture `postshiba doctor --json`; read it with `doctor-read.mjs`. A green doctor does not prove the deployed caller or domain. Grade [readiness](references/readiness.md) with `readiness.mjs`; report provider, caller, recipient, webhook and post-check separately. Verify a signed event for the intended tenant and cluster reached its consumer; a sample event is not live proof.
- Setup writes: specify the exact tenant, cluster, domain, credential or webhook change before approval. Reuse a known live credential; unknown inventory is not empty. Check current [agent tooling](references/agent-tooling.md) and read back approved changes.
- Warmup: verify the pool applies to the stream and check the [pool guidance](references/warmup-and-pools.md) before choosing shared or dedicated.
- Launch: keep missing post-send evidence unknown. If a send times out, check the [idempotency or reference path](references/provider-truths.md#credentials-and-send-paths) before attempting a retry.
- List hygiene: check [Shield signup protection](references/provider-truths.md#shield-shieldshiba-signup-protection) without exposing credentials or changing settings without exact approval.

**Playbooks:** [Deliverability incident](../../email-mode/playbooks/deliverability-incident.md), [Move to a new ESP](../../email-mode/playbooks/move-to-a-new-esp.md), [Launch send](../../email-mode/playbooks/launch-send.md), [Warmup](../../email-mode/playbooks/warmup.md), [New sending domain](../../email-mode/playbooks/new-sending-domain.md), [List import and hygiene](../../email-mode/playbooks/list-import-and-hygiene.md).
