# Moving into PostShiba

Read the core [cutover and rollback reference](../../../esp-migration/references/cutover-and-rollback.md) first. These are PostShiba details, not an alternative procedure. See the [dated sources](sources.md).

## Inventory and proof

- Inventory each exact From host. Unlike an SES domain identity, verifying `example.com` does not cover `mail.example.com`.
- Record production approval, each intended cluster's `sending_ready` status, the deployed caller's credential scope, and a signed event reaching its consumer. External recipients are refused before production approval. Use the [PostShiba readiness reader](../../postshiba/SKILL.md) before marking the core inventory's destination ready.
- Match the old ESP's events to PostShiba's SendGrid-style event array. It has seven event kinds and no opens or clicks. Any consumer that relies on those signals needs a replacement trigger.

## DNS

- Publish the DKIM CNAME at `{selector}._domainkey.{host}` (default selector `ps1`) and return-path CNAME at `rp.{host}`, with the targets shown for the domain. Leave the old DKIM, SPF and return-path records in place through rollback.
- PostShiba can import a DKIM private key. For a move between ESPs, generate a fresh key instead and verify its strength. If the old ESP owns the required selector or `rp.` name, resolve the conflict; use a new sending subdomain if needed.
- Deleting and recreating a domain changes its ID and DKIM target, and the old key isn't recoverable. Read back the current domain and exact records, then verify again; changing the selector alone is not a rollback.

## Route and revert

- PostShiba's SES and Resend guides describe test sends first, then about 10%, 25%, 50% and 100% held through the rollback window. These are guide stages, not receiver rules. Advance only after the core gates clear and the operator approves the exact change. Start with engaged cohorts; see [warmup and pools](../../postshiba/references/warmup-and-pools.md).
- Bind each message to one route. A PostShiba `message_id` records acceptance, not placement. If reverting, move only new messages back to the old ESP and keep the PostShiba webhook for late events.
- Never delete imported suppressions on rollback. Page through `GET …/suppressions` and carry new opt-outs and complaints back before the old ESP sends again.

A move between PostShiba tenants is not a move between ESPs. See the [domain move facts](../../postshiba/references/provider-truths.md#moving-a-domain-between-tenants); this card does not execute that move.
