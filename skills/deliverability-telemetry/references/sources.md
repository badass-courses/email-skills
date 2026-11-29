# Telemetry sources: what each can and can't answer

## ESP webhooks and events

Typical event kinds (names vary by ESP; map yours onto these):

| Kind | Means | Feeds |
| --- | --- | --- |
| sent / processed | the ESP handed it to its MTA | denominator of attempts |
| delivered | the receiver answered 2xx | acceptance |
| deferred / delivery_delayed | 4xx, the MTA will retry | deferral rate, reasons |
| bounced (hard) | 5xx or retries exhausted | hard-bounce rate, suppressions |
| bounced (soft) | 4xx reported as a bounce by some ESPs | reasons; not a suppression on first sight |
| complained | feedback-loop report (not from Gmail) | FBL complaint rate |
| opened | machine opens inflate it; weak signal | avoid for placement |
| clicked | a person (mostly) acted | Provider Response Index |
| suppressed | the ESP refused to send to a listed address | list hygiene, not deliverability |

Can't answer: placement, Gmail complaints (Gmail sends no per-message FBL to most senders), or anything the ESP never saw.

## Third-party monitor

A hosted monitor that ingests ESP webhooks and watches blocklists and provider signals. Good for top reasons per provider, spike alerts and blocklist hits. It sees only what the ESP forwarded to it, and its "normal" bands are its own construction, not a receiver's rule. Bind it per project in the project's own runbook.

If you use Tatami, see the [Tatami card](../../providers/tatami/SKILL.md).

## Gmail Postmaster Tools API v2

Primary reference: Google, `domains.getComplianceStatus` and `domains.domainStats.query`, developers.google.com/workspace/gmail/postmaster/reference/rest/v2 (opened 2026-11-29). Tool shape cross-read from `optipub/gmail-postmaster-tools-mcp`.

- `domainStats.query` metrics: `SPAM_RATE`, `AUTH_SUCCESS_RATE` (filter `auth_type=spf|dkim|dmarc`), `TLS_ENCRYPTION_RATE`, `TLS_ENCRYPTION_MESSAGE_COUNT`, `DELIVERY_ERROR_RATE`, `DELIVERY_ERROR_COUNT`, `FEEDBACK_LOOP_SPAM_RATE`, `FEEDBACK_LOOP_ID`.
- `getComplianceStatus` rows (each `COMPLIANT` or `NEEDS_WORK`): `SPF`, `DKIM`, `SPF_AND_DKIM`, `DMARC_POLICY`, `DMARC_ALIGNMENT`, `MESSAGE_FORMATTING`, `DNS_RECORDS`, `ENCRYPTION`, `USER_REPORTED_SPAM_RATE`, `ONE_CLICK_UNSUBSCRIBE`, `HONOR_UNSUBSCRIBE`.
- `deliverabilityStatusVerdict.reason`: `USER_FEEDBACK_POSITIVE`, `USER_FEEDBACK_LOW`, `MESSAGE_VOLUME_LOW`, `USER_FEEDBACK_NEGATIVE`, `SENDER_NOT_COMPLIANT`, `SMTP_ERRORS_HIGH`, `SPAM_RATE_HIGH` ("the spam rate is above 0.1%").
- **v2 has no domain or IP reputation labels.** The High/Medium/Low/Bad labels went with v1. Anyone quoting "domain reputation: high" is reading an old screenshot.
- Covers Gmail personal accounts only, for verified domains, with a lag of a day or more. Low-volume days return no rows: that's UNKNOWN, not zero.

Map into `check-triggers` input as `postmaster.gmail = { date, spam_rate, deliverability_reason, needs_work: [row names] }`.

## DMARC aggregate reports (RUA)

XML per reporter per day, often gzip or zip. They say which IPs sent as your domain, how many messages, and whether SPF and DKIM passed and aligned. They can't say placement, content or complaints. See [dmarc-rua.md](dmarc-rua.md).

## Seed tests

A message sent to seed mailboxes at several providers shows the folder those accounts chose today. Seeds have no history with you, so they read a different population from your real list. Use them as a spot check on content and authentication, never as your inbox rate.

## Upstream read

Read only, never run. Each pinned at the commit read on 2026-11-29.

| Repo | Commit | Used for |
| --- | --- | --- |
| `808enzo/chappie` | `4fd3e557d7f6cc80c12572c5472381b316c66cec` (2026-11-24) | acceptance vs placement, no uncited norms, Provider Response Index, swap-isn't-a-cure, reading discipline |
| `optipub/gmail-postmaster-tools-mcp` | `df71e5dfbb5f1d201c029077a164592b195a2917` (2026-07-22) | Postmaster v2 metric names and endpoints |
| `dmarcguardhq/parse-dmarc` | `e862d64f2c2435eb441ab905b0d5512e359e951f` (2026-11-25) | gzip/zip unwrapping, 16 MB decompression ceiling |
| `domainaware/parsedmarc` | `2145cd21862ade0a51cf2a37d42d4d3094dfb8f8` (2026-11-23) | RFC 7489 vs RFC 9990 schema differences, policy override types |

Standards: RFC 5321 (reply codes), RFC 3463 and RFC 7372 (enhanced status codes), RFC 7489 appendix C and RFC 9990 (aggregate report schema), RFC 9989 (DMARC policy).
