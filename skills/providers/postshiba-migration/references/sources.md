# Sources

Read on 2026-11-29 unless noted. Upstream repos were read-only: nothing was installed or run.

- Suppressions API reference: https://www.postshiba.com/docs/api-reference/suppressions.md (import shape, reasons, 10,000 cap, plus-tag matching, `bulk_delete`).
- Switching from Amazon SES: https://www.postshiba.com/docs/migration-guides/amazon-ses.md (inventory, concept map, DNS beside the old records, parallel-run stages, rollback, "imported rows have the reason Manual").
- Switching from Resend: https://www.postshiba.com/docs/migration-guides/resend.md (same structure; event map).
- Add and verify a domain: https://www.postshiba.com/docs/add-a-domain.md, and managing domains: https://www.postshiba.com/docs/dashboard/domains/manage-domains.md (DKIM CNAME, `rp.` return-path, imported keys, refresh, primary).
- Set up IP pools and warm up dedicated IPs: https://www.postshiba.com/docs/guides/set-up-ip-pools-and-warm-up.md (engaged-first ramp).
- Export the suppression list: https://www.postshiba.com/docs/knowledge-base/how-do-i-export-my-suppression-list.md (reverse direction for rollback).
- `postshiba/postshiba-skills` at `340d7f7306b01de9b802cc463e9e883a0afed723` (2026-11-28): `skills/postshiba/tools.md` maps `import_suppression` to `POST /api/v1/teams/:obfuscated_team_id/suppressions/import`. `skills/postshiba-import-dkim` covers importing a key, which this skill advises against for ESP moves.

For standards and generic migration methods, see [core sources](../../../esp-migration/references/sources.md) and [PostShiba operations sources](../../postshiba/references/sources.md).
