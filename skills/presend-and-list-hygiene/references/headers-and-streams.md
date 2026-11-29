# Headers and streams

The rules behind `presend-check.mjs`'s header findings. Unsubscribe checks run on `--stream bulk` (the default: broadcasts and sequences). DKIM, alignment and From checks run on both streams.

## One-click unsubscribe (RFC 8058)

Gmail requires marketing and subscribed messages to support one-click unsubscribe from senders of more than 5,000 messages a day to Gmail accounts, plus a clearly visible unsubscribe link in the body (Google, "Email sender guidelines", support.google.com/mail/answer/81126, requirements effective 1 Feb 2024; read 2026-11-29). Yahoo asks bulk senders for a working `List-Unsubscribe` header with one-click, strongly recommends the RFC 8058 POST method, and expects unsubscribes honoured within 2 days (Yahoo Sender Hub, senders.yahooinc.com/best-practices, read 2026-11-29).

| id | Severity | Rule |
| --- | --- | --- |
| `list-unsubscribe-missing` | fail | No `List-Unsubscribe` header. |
| `list-unsubscribe-no-https` | fail | No `https:` URI in the header. RFC 8058 one-click works only over an HTTPS URI; `mailto:` alone isn't one-click. Keeping a `mailto:` alongside it is fine. |
| `list-unsubscribe-post-missing` | fail | `List-Unsubscribe-Post` is absent or isn't exactly `List-Unsubscribe=One-Click`. |
| `body-unsubscribe-missing` | fail | No link in the body whose text or URL says unsubscribe, opt out or preferences. Gmail requires one. A preference page is fine if it unsubscribes without a login. |

The endpoint must accept a POST with body `List-Unsubscribe=One-Click`, with no login and no confirmation step. Mailbox providers and personal agents send that POST without a person present. A GET to the same URL can show a confirmation page.

## DKIM must cover both headers

RFC 8058 section 4 requires a valid DKIM signature that covers `List-Unsubscribe` and `List-Unsubscribe-Post` in its `h=` tag. Without that, a relay could rewrite the unsubscribe target.

| id | Severity | Rule |
| --- | --- | --- |
| `dkim-missing` | fail | No `DKIM-Signature`. You probably captured a draft or preview; capture a delivered seed copy. |
| `dkim-unaligned` | fail | No signature's `d=` shares the From organizational domain. Gmail and Yahoo bulk rules require DMARC alignment through SPF or DKIM, and an ESP's shared domain doesn't align. |
| `dkim-h-missing-unsubscribe` | fail | No aligned signature lists both headers in `h=`. Another signature (for example the ESP's own) covering them doesn't count. |

## Opaque unsubscribe tokens

The unsubscribe URI should carry an opaque token that maps to the contact on the server: random, or HMAC-signed and looked up on the server. Never put the recipient address in it. Unsubscribe URLs end up in forwarded mail, logs, link scanners and referrer headers. An address in base64 is still an address. One ESP default observed in one deployment base64-encoded the recipient address into the URL whenever the sender didn't supply its own header.

| id | Severity | Rule |
| --- | --- | --- |
| `unsubscribe-token-exposes-address` | fail | A `List-Unsubscribe` URI contains an email address raw, percent-encoded, or inside a base64 or base64url token (including base64 JSON). For `mailto:` URIs, only the query is checked, because the mailbox itself is expected. |
| `body-unsubscribe-exposes-address` | warn | The same, in a body unsubscribe link. |

The script's findings never echo the address or the token.

## From and Return-Path alignment

| id | Severity | Rule |
| --- | --- | --- |
| `from-unparseable` | fail | Need exactly one `From` header with one address (RFC 5322). |
| `return-path-unaligned` | warn | The Return-Path (envelope sender) domain isn't under the From organizational domain, so SPF can't align and DMARC rests on DKIM alone. That works, but you have one leg instead of two. A custom return-path subdomain fixes it. |
| `return-path-absent` | info | Drafts and previews have no Return-Path. Use a delivered copy. |

Alignment here is relaxed: organizational domains match. The script guesses the organizational domain from the last two labels. Pass `--org-domain` when the domain sits under a multi-label public suffix. A DNS-side audit of SPF, DKIM keys and DMARC policy belongs to email-auth-dns.

## Keep transactional and bulk apart

Send receipts, password resets and login codes on a different stream and identity from broadcasts: a separate subdomain at least, and ideally a separate ESP stream or IP pool. A complaint spike on a launch shouldn't delay a login code, and link tracking added for marketing shouldn't rewrite links in a confirmation email (postmark-skills compliance reference: "Never mix types in the same Message Stream"; resend email-best-practices compliance reference).

| id | Severity | Rule |
| --- | --- | --- |
| `stream-shared-domain` | warn | A bulk message's From domain equals `--transactional-domain`. |

Run transactional templates through the gate with `--stream transactional` to skip the unsubscribe rules. CAN-SPAM exempts transactional or relationship messages from the unsubscribe mandate, but only if they carry no promotion.
