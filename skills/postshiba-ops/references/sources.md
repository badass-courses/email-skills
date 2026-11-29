# Sources

Read 2026-11-29, read-only. Upstream repositories were cloned for reading; none of their scripts were run or installed.

## Repositories

| Repository | Commit | Commit date | Used for |
| --- | --- | --- | --- |
| [postshiba/postshiba-skills](https://github.com/postshiba/postshiba-skills) | `340d7f7306b01de9b802cc463e9e883a0afed723` | 2026-11-28 | The skill pack, `skills/postshiba/tools.md` (MCP registry, 71 tools), README MCP limits |
| [postshiba/postshiba-cli](https://github.com/postshiba/postshiba-cli) | `d5410f7b70a57b1f8fa15a5932e1114f0f31e63d` | 2026-11-28 | `src/doctor.js` (doctor output shape), `src/render.js` (`domainVerified`, DNS rows), `src/cli.js` (doctor exit code), package `@postshiba/cli` 0.2.0 |

## PostShiba docs

Each fetched as markdown from `https://www.postshiba.com/docs/<path>.md` on 2026-11-29.

| Cited as | Path |
| --- | --- |
| Add and verify a domain | `add-a-domain` |
| Connect MCP | `connect-mcp` |
| Choose a send path | `sending-emails` |
| Build an ESP | `guides/build-an-esp` |
| Protect sign-ups guide | `guides/protect-signups-with-shieldshiba` |
| Set up IP pools and warm up | `guides/set-up-ip-pools-and-warm-up` |
| Tenants | `dashboard/tenants/introduction` |
| Managing API keys | `dashboard/api-keys/introduction` |
| Clusters | `dashboard/clusters/introduction` |
| Verified domains | `dashboard/domains/introduction` |
| Managing domains | `dashboard/domains/manage-domains` |
| Return-path | `dashboard/domains/custom-return-path` |
| How to manage suppressions | `dashboard/emails/email-suppressions` |
| Email bounces | `dashboard/emails/email-bounces` |
| Managing webhooks | `webhooks/introduction` |
| Event types | `webhooks/event-types` |
| Retries and replays | `webhooks/retries-and-replays` |
| Verify webhook requests | `webhooks/verify-webhooks-requests` |
| How do recipients unsubscribe? | `knowledge-base/how-do-recipients-unsubscribe` |
| Tenants API | `api-reference/tenants` |
| Sending domains API | `api-reference/domains` |
| Sending API | `api-reference/sending` |
| SMTP credentials API | `api-reference/smtp-credentials` |
| Suppressions API | `api-reference/suppressions` |
| Webhooks API | `api-reference/webhooks` |
| ShieldShiba API | `api-reference/shield` |
| Receiving | `dashboard/receiving/introduction` |

The docs index is `https://www.postshiba.com/docs/index.md`; the OpenAPI document is linked from it.

## Live check

- 2026-11-29: `HEAD https://postshiba.com/shield/v1/widget.js` returned `308` with `location: https://www.postshiba.com/shield/v1/widget.js`.

## Observed in one deployment

Claims marked "observed in one deployment" come from one production integration's operator notes. No deployment, tenant or customer is named here. Recheck each against current docs before relying on it.

## Standards

- RFC 8058: one-click unsubscribe (`List-Unsubscribe-Post`).
