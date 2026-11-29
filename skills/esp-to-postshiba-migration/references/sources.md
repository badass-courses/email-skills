# Sources

Read on 2026-11-29 unless noted. Upstream repos were read-only: nothing was installed or run.

## PostShiba

- Suppressions API reference: https://www.postshiba.com/docs/api-reference/suppressions.md (import shape, reasons, 10,000 cap, plus-tag matching, `bulk_delete`).
- Switching from Amazon SES: https://www.postshiba.com/docs/migration-guides/amazon-ses.md (inventory, concept map, DNS beside the old records, parallel-run stages, rollback, "imported rows have the reason Manual").
- Switching from Resend: https://www.postshiba.com/docs/migration-guides/resend.md (same structure; event map).
- Add and verify a domain: https://www.postshiba.com/docs/add-a-domain.md, and managing domains: https://www.postshiba.com/docs/dashboard/domains/manage-domains.md (DKIM CNAME, `rp.` return-path, imported keys, refresh, primary).
- Set up IP pools and warm up dedicated IPs: https://www.postshiba.com/docs/guides/set-up-ip-pools-and-warm-up.md (engaged-first ramp).
- Export the suppression list: https://www.postshiba.com/docs/knowledge-base/how-do-i-export-my-suppression-list.md (reverse direction for rollback).
- `postshiba/postshiba-skills` at `340d7f7306b01de9b802cc463e9e883a0afed723` (2026-11-28): `skills/postshiba/tools.md` maps `import_suppression` to `POST /api/v1/teams/:obfuscated_team_id/suppressions/import`. `skills/postshiba-import-dkim` covers importing a key, which this skill advises against for ESP moves.

## Old ESPs

- Resend list suppressions: https://resend.com/docs/api-reference/suppressions/list-suppressions.md. Email suppressions: https://resend.com/docs/dashboard/emails/email-suppressions.md. List contacts: https://resend.com/docs/api-reference/contacts/list-contacts.md.
- Amazon SES v2 `SuppressedDestinationSummary`: https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SuppressedDestinationSummary.html.
- Postmark Suppressions API: https://postmarkapp.com/developer/api/suppressions-api (dump per message stream; reasons and origins).
- Loops contact properties: https://loops.so/docs/contacts/properties. Export contacts: https://loops.so/docs/contacts/export-contacts. Check contact suppression: https://loops.so/docs/api-reference/check-contact-suppression.

## Practice

- `CosmoBlk/email-marketing-bible` at `09467c2c45772a8c45341d75011ddfc780094c38` (2026-11-12): `SKILL.md` line 150 and `references/deliverability.md` §8 (switching-ESP runbook: suppressions first, never from a subscriber CSV, transactional last, old account read-only for 30 days).
- One deployment’s internal move procedure (2026-10), generic parts only: delete-and-recreate changes the domain id and DKIM target, rollback is a coordinated move, suppressions are copied add-only.
- RFC 8301 (DKIM key sizes).

## Observed in one deployment

- A provider believed retired was still receiving signups and buyer writes from several code paths, and an old ESP API key was committed in source.
- Broadcast images were hotlinked from an old ESP's CDN and served with `content-type: application/octet-stream`.
