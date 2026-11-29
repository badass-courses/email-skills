# Audience and list hygiene

Who a send may go to, and how the list stays sendable between sends. `wave-plan.mjs` enforces the parts that are countable.

## Exclusions, every send

Record a count for each, even when it's 0. `wave-plan.mjs` fails with `exclusion-missing` if any is absent.

- **buyers**: people who already bought what this email sells. Mailing them a launch offer is the fastest route to complaints and refund requests.
- **refunds**: refunded or charged-back customers, for anything promotional.
- **suppressions**: hard bounces, complaints and manual blocks. These are permanent for marketing (resend list-management reference: hard bounce and complaint are "never unsuppress").
- **unsubscribes**: per list or topic, and global. Honour them within 2 days (Yahoo Sender Hub, read 2026-11-29). CAN-SPAM and CASL allow 10 business days (postmark-skills compliance reference), but the receivers' rule is stricter.

Apply the suppressions inside the ESP at send time, not only in the exported segment. A suppression added after you exported still has to stop the send.

## Where suppressions come from

`suppressionSource` must be `esp-suppression-api` or `full-suppression-export`. A **subscriber export** (the list of active contacts) is the wrong source: it leaves out the people who unsubscribed, bounced or complained, because they're no longer subscribers. Building suppressions from one silently re-mails them (email-marketing-bible switching runbook). `wave-plan.mjs` fails with `suppression-from-subscriber-export`.

Moving suppressions into a new ESP is the [ESP migration card's job](../../esp-migration/SKILL.md). This skill only checks that the send uses a real source.

## Opt-in source

Mail only contacts with consent on record for this kind of message. Double opt-in (a confirmation click) gives the strongest record and the cleanest list (postmark-skills list-management reference). Contacts with no completed confirmation go in the `unconfirmed` bucket, and the planner holds them.

Buyer status isn't marketing consent everywhere. Under CASL and GDPR, check the basis for this content.

## Engagement window

Build buckets on **clicks**, not opens. Apple Mail Privacy Protection pre-fetches images, so an open may be a machine (postmark-skills deliverability reference; email-marketing-bible measurement rules). `signal: "opens"` produces the `engagement-by-opens` warning.

Default tiers, which follow email-marketing-bible's engagement tiers (EMB policy, 9 Oct 2026):

| Bucket | Last click | Treatment |
| --- | --- | --- |
| `new_0_30d` | confirmed signup in the last 30 days, counted from signup | first wave |
| `engaged_30d` | 0 to 30 days | first wave |
| `engaged_31_60d` | 31 to 60 days | second wave (window 60 or 90) |
| `engaged_61_90d` | 61 to 90 days | third wave (window 90) |
| `engaged_91_180d` | 91 to 180 days | held: re-engagement send only |
| `engaged_over_180d` | over 180 days | held: sunset |
| `unconfirmed` | no confirmed opt-in | held |

Set `options.engagementWindowDays` to 30, 60 or 90. Use 30 for a recovery send after a complaint or spam-rate alert. Any other bucket name is held with `unknown-bucket` until someone decides where it belongs.

## Sunset rule

1. A contact reaches 91 days without a click: they get re-engagement sends only, at most one or two ("still want these?").
2. No click within 14 to 30 days of the re-engagement send: suppress them for marketing (resend list-management reference: wait 14 to 30 days, then remove).
3. Over 180 days without a click: suppress for marketing. Keep the record; don't delete it, so a re-import can't revive the contact.

Zero bounces doesn't mean anyone is reading. A dead address can keep accepting mail (email-marketing-bible deliverability reference). Sunset on engagement, not on bounces.

## Ongoing hygiene

| Event | Action | When |
| --- | --- | --- |
| Hard bounce | suppress | immediately (webhook) |
| Complaint | suppress | immediately (feedback loop or webhook) |
| Unsubscribe | remove from marketing | immediately; 2 days at most |
| Repeated soft bounce | suppress after about 3 in a row | daily review |
| Not mailed in about 90 days | verify before mailing; send engaged first | before the next send |

Source: resend list-management reference; email-marketing-bible switching runbook for the 90-day verify rule.
