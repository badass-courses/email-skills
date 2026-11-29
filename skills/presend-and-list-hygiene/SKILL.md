---
name: presend-and-list-hygiene
description: Check delivered mail and plan waves from a consented and suppressed audience.
disable-model-invocation: true
---

# presend-and-list-hygiene

| Script | Input | Answer |
| --- | --- | --- |
| [`presend-check.mjs`](scripts/presend-check.mjs) | Raw delivered `.eml` or stdin; optional asset manifest and stream or domain flags | [Message findings](references/message-checks.md) and [header checks](references/headers-and-streams.md) |
| [`wave-plan.mjs`](scripts/wave-plan.mjs) | [Segment summary JSON](references/pacing.md#input) or stdin | Sendable, held and excluded cohorts, waves and hold points |

Both exit 0 for pass, 1 for review, 2 for fail or invalid input. See [audience and hygiene](references/audience-and-hygiene.md), the [pre-send packet](references/presend-packet.md) and [sources](references/sources.md).

These tools do not authorize writes or sends; get approval of the exact action before changing live state.

**Playbooks:** [Launch send](../email-mode/playbooks/launch-send.md), [Sunset unengaged](../email-mode/playbooks/sunset-unengaged.md), [Warmup](../email-mode/playbooks/warmup.md), [Presend check](../email-mode/playbooks/presend-check.md), [List import and hygiene](../email-mode/playbooks/list-import-and-hygiene.md).
