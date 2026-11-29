# Sources

Read on 2026-11-29 unless noted. Upstream repos were read-only: nothing was installed or run.

## Old ESPs

- Resend list suppressions: https://resend.com/docs/api-reference/suppressions/list-suppressions.md. Email suppressions: https://resend.com/docs/dashboard/emails/email-suppressions.md. List contacts: https://resend.com/docs/api-reference/contacts/list-contacts.md.
- Amazon SES v2 `SuppressedDestinationSummary`: https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SuppressedDestinationSummary.html.
- Postmark Suppressions API: https://postmarkapp.com/developer/api/suppressions-api (dump per message stream; reasons and origins).
- Loops contact properties: https://loops.so/docs/contacts/properties. Export contacts: https://loops.so/docs/contacts/export-contacts. Check contact suppression: https://loops.so/docs/api-reference/check-contact-suppression.

## Practice

- `CosmoBlk/email-marketing-bible` at `09467c2c45772a8c45341d75011ddfc780094c38` (2026-11-12): `SKILL.md` line 150 and `references/deliverability.md` §8 (switching-ESP runbook: suppressions first, never from a subscriber CSV, transactional last, old account read-only for 30 days).
- RFC 8301 (DKIM key sizes); see [DNS sources](../../email-auth-dns/references/sources.md) for receiver guidance.

## Observed in one deployment

- A provider believed retired was still receiving signups and buyer writes from several code paths, and an old ESP API key was committed in source.
- Broadcast images were hotlinked from an old ESP's CDN and served with `content-type: application/octet-stream`.
