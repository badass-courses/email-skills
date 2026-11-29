---
name: deliverability-telemetry
description: Classify SMTP replies, surface pause triggers and read DMARC aggregate reports.
disable-model-invocation: true
---

# deliverability-telemetry

| Script | Input | Answer |
| --- | --- | --- |
| [`classify-reply.mjs`](scripts/classify-reply.mjs) | Reply lines in a text file or stdin | [Classes](references/smtp-classes.md); 0 classified, 1 unknowns, 2 empty or unreadable |
| [`check-triggers.mjs`](scripts/check-triggers.mjs) | [Provider counts, signature history, send counts and Postmaster JSON](references/triggers.md) or stdin | 0 green, 1 watching or unknown, 2 needs operator or bad input |
| [`dmarc-rua.mjs`](scripts/dmarc-rua.mjs) | [XML, gzip or zip reports and optional known-sender JSON](references/dmarc-rua.md) | 0 ready, 1 review or unknown, 2 not ready or input error |

Use [source limits](references/sources.md), [measurement cautions](references/epistemics.md) and the [report format](references/report-format.md) to keep acceptance, placement and coverage separate.

These tools do not authorize writes or sends; get approval of the exact action before changing live state.

**Playbooks:** [Deliverability incident](../email-mode/playbooks/deliverability-incident.md), [Move to a new ESP](../email-mode/playbooks/move-to-a-new-esp.md), [Launch send](../email-mode/playbooks/launch-send.md), [Warmup](../email-mode/playbooks/warmup.md), [New sending domain](../email-mode/playbooks/new-sending-domain.md).
