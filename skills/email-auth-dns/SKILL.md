---
name: email-auth-dns
description: Audit published SPF, DKIM, DMARC, BIMI, MTA-STS and TLS-RPT.
disable-model-invocation: true
---

# email-auth-dns

| Script | Input | Answer |
| --- | --- | --- |
| [`audit-dns.mjs`](scripts/audit-dns.mjs) | [DNS capture JSON](references/input-format.md), or `--live DOMAIN` with known selectors and return-paths | Ranked findings; 0 info only, 1 warnings, 2 failures or bad input |

Use the [finding index](references/findings.md) for protocol details, the [DMARC ladder](references/dmarc.md#the-ladder) for policy changes and [sources](references/sources.md) for standards and pins. DNS alone does not prove what a message used.

These tools do not authorize writes or sends; get approval of the exact action before changing live state.

**Playbooks:** [Move to a new ESP](../email-mode/playbooks/move-to-a-new-esp.md), [New sending domain](../email-mode/playbooks/new-sending-domain.md).
