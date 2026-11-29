# Cutover and rollback

Read this before DNS changes, traffic cutover or promising anyone a rollback.

## Order and why

1. **Outside a launch window.** A launch is the worst time for unknown reputation and new failure modes. Move after it, and use the time before it to stand PostShiba up beside the old ESP: telemetry, domains and suppressions. The 14-day buffer is this skill's policy, not a receiver rule.
2. **Telemetry before the move.** Without old-ESP bounce, complaint and deferral rates you can't tell whether the new path is worse.
3. **Suppressions before any send.**
4. **Transactional before bulk, by default.** Transactional mail is low-volume and goes to engaged recipients, and PostShiba's warm-up guide starts with exactly that ("receipts, replies, people who signed in this week"). The email-marketing-bible runbook says the opposite: move transactional last, to keep critical mail off an unproven path. Pick one and write the reason into the inventory's `order.reason`. The planner blocks bulk-first only when no reason is given.
5. **Callers and webhooks follow their stream.** Repoint each caller in the slice it belongs to. Replace each old webhook before its stream's last message leaves the old ESP.

## Parallel run

PostShiba's SES and Resend migration guides (read 2026-11-29) describe a staged parallel run. Stage 1 is test sends only. Then about 10%, 25% and 50%, then 100% held through the rollback window. Each step waits until bounce, deferral and complaint rates look like the old ESP's. Route each message to exactly one provider through a stable slice, such as one message type or a set of tenants, and record the provider with each message so retries stay on it. The ramp ladder and IP-pool warm-up are owned by `postshiba-ops` ([`postshiba-ops/SKILL.md`](../../postshiba-ops/SKILL.md)). Send engaged cohorts first.

## DNS during the move

- PostShiba's records are a DKIM CNAME at `{selector}._domainkey.{host}` (selector `ps1` by default) and a return-path CNAME at `rp.{host}`. They sit beside the old ESP's records. Leave the old DKIM, SPF and return-path records in place until the rollback window closes (PostShiba migration guides).
- PostShiba lets you import the old ESP's DKIM private key. Don't: generate a fresh key, then decode the published key and confirm 2048 bits (RFC 8301 sets 1024 as the floor; Gmail recommends 2048). The old key may be weaker and is held by the old provider.
- If the old ESP already uses `rp.` or the same selector on that host, the records collide. Send from a new subdomain.
- Keep DMARC at its current policy through the move. Tightening it mid-move turns a missed alignment into rejected mail at the moment you can least tell why. Loosening it hides the failures. Change policy after the move settles, using `email-auth-dns` ([`email-auth-dns/SKILL.md`](../../email-auth-dns/SKILL.md)).
- Some DNS APIs rotate a record's id on update. Save the id each change returns, since rollback needs the current one.

## What can and can't be undone

| Change | Reversible? | How |
| --- | --- | --- |
| Routing a slice to PostShiba | Yes | Point new messages back at the old ESP. Never resend anything that has a PostShiba `message_id`: it was accepted and may still deliver. Keep the PostShiba webhook running for late events. |
| Caller deploy | Yes | Revert through the same review path. Old credentials stay live until decommission. |
| PostShiba DKIM and return-path records | Yes | They sit beside the old records. Remove them only if PostShiba is abandoned. |
| DMARC policy | Yes, slowly | Receivers cache it. This is why it stays put during the move. |
| Suppression import | Don't | Removable with `bulk_delete`, but never as a rollback. Carry suppressions gathered on PostShiba **back** to the old ESP. |
| Unsubscribes and complaints on PostShiba | Must flow back | Export them (`GET …/suppressions`, paginated) and import them into the old ESP before it sends again. |
| A PostShiba domain deleted and recreated | Partly | The domain id and DKIM target change, and the old key isn't recoverable. Publish the new target and save the new record id. A DNS-only or selector-only rollback after delete-and-recreate is unsafe. See the [domain move endpoint facts](../../postshiba-ops/references/provider-truths.md#moving-a-domain-between-tenants). |
| Rotated credential | No | Issue a new key to any caller you missed. Never restore the leaked one. |
| Mail sent | No | Only future routing changes. |
| Old ESP account closed | No | Its suppression history, keys and event logs go with it. Export everything first and keep it read-only through the rollback window. The email-marketing-bible runbook suggests 30 days. |

Rollback after a delete-and-recreate is a coordinated move, not a DNS edit. Re-read the current domain, record ids, selector and suppressions, act on what you read, and verify again.
