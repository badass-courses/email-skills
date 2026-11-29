# Sources

Upstream repos were read, never run or installed. Commits were pinned on 2026-11-29.

| Source | Commit (date) | Used for |
| --- | --- | --- |
| `CosmoBlk/email-marketing-bible` (MIT) | `09467c2c45772a8c45341d75011ddfc780094c38` (2026-11-12) | The "send it" approval and send packet (SKILL.md §0, §4); image budgets under 200 KB each and 800 KB total; engagement tiers and the ramp rule (references/thresholds.md, EMB policy); "never build suppressions from a subscriber CSV" (references/deliverability.md switching runbook). Its vendor promotion was skipped. |
| `resend/email-best-practices` (MIT) | `cf5438cf10970d715dd204de721ffc89869d8f6d` (2026-10-09) | Suppression reasons and permanence, the hygiene cadence, re-engagement timing (references/list-management.md); unsubscribe header requirements (references/compliance.md). |
| `ActiveCampaign/postmark-skills` | `b8e0c5051b3ac1f3b9de55765d398dc7490d5858` (2026-11-10) | Separating transactional and broadcast streams; CAN-SPAM, GDPR and CASL tables, including 10 business days for opt-outs (postmark-email-best-practices/references/compliance.md); the Apple MPP open-rate caveat (references/deliverability.md); double opt-in (references/list-management.md). Its Postmark-specific API skills were skipped. |
| `andrewluxem/email-deliverability-suite` (MIT) | `5b53d6ceda841095f038a79a6e12533c2285093d` (2026-09-28) | The 0/1/2 gate verdict and exit codes, and the 102 KiB Gmail clip constant (src/deliv/copy_check.py). That tool exits 3 for unreadable input; this pack keeps to 0/1/2 and reports unreadable input as a fail (`input-error`), so a broken run still blocks. |

## Receiver rules

- Google, "Email sender guidelines", https://support.google.com/mail/answer/81126. Read 2026-11-29. Senders of more than 5,000 messages a day to Gmail accounts must, from 1 Feb 2024, support one-click unsubscribe for marketing and subscribed messages, include a clearly visible unsubscribe link in the body, and keep the Postmaster spam rate below 0.10% and never reach 0.30%. Ramp changed traffic separately.
- Yahoo Sender Hub, "Sender Best Practices", https://senders.yahooinc.com/best-practices/. Read 2026-11-29. Bulk senders need a working `List-Unsubscribe` with one-click, with the RFC 8058 POST method strongly recommended. Honour unsubscribes within 2 days and keep the spam rate below 0.3%.

## Standards

- RFC 8058, "Signaling One-Click Functionality for List Email Headers": HTTPS URI, `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, and DKIM covering both headers (section 4).
- RFC 2369, the `List-Unsubscribe` header.
- RFC 5322, a single `From` header.
- RFC 6376, DKIM `d=` and `h=` tags.
- RFC 7489 and its successor RFC 9989 (DMARCbis), identifier alignment. The DNS side belongs to email-auth-dns.

## Marked as pack policy or observation

- The 90 KiB near-clip margin, the 2-hour hold, and the 14-day silence threshold are pack policy. Tune them per list.
- The burst-and-silence pattern, an animated GIF of about 1 MB, and an ESP default that base64-encoded the recipient address into its unsubscribe URL were each observed in one deployment.
