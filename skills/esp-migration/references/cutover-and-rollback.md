# Cutover and rollback

Read this before DNS changes, traffic cutover or promising anyone a rollback.

## Order and why

1. **Outside a launch window.** Use the time before the move to prepare telemetry, domains and suppressions beside the old ESP. The planner's 14-day buffer is pack policy, not a receiver rule.
2. **Telemetry before the move.** Capture old-ESP bounce, complaint and deferral counts and rates. Without a baseline you can't tell whether the new path is worse.
3. **Suppressions before any send.** Read back the destination's imports and make both send paths respect new opt-outs and complaints while they run in parallel.
4. **Choose the first stream.** The planner defaults to transactional first: this can be a lower-volume stream with recently active recipients. The email-marketing-bible runbook recommends moving critical transactional mail last to keep it off the unproved path. Pick the order that fits the risk and enter a reason for bulk-first in `order.reason`.
5. **Callers and event consumers follow their stream.** Repoint each caller in its slice. Prove the replacement event route before moving that stream; retain the old one for late events.

## Parallel run

Start with approved test mail and prove the sending and receipt paths. Move engaged cohorts in stable slices, such as a message type or a fixed set of accounts. Route each message to exactly one provider and record that provider so retries don't drift. Compare bounce, deferral and complaint rates against the old ESP before asking to advance a slice. The [Warmup playbook](../../email-mode/playbooks/warmup.md) owns ramp holds. Use your provider's card if one exists for its specific ramp guidance.

## DNS during the move

- Publish the destination's DKIM and return-path records beside the old ESP's. Leave the old DKIM, SPF and return-path records until the rollback window closes. If a required name is occupied, use a non-conflicting name or a new sending subdomain.
- Generate a fresh DKIM key rather than reusing the old provider's private key. The pack checks for 2048 bits when using RSA; see the [DKIM reference](../../email-auth-dns/references/dkim.md) for receiver guidance and other algorithms.
- Keep DMARC policy unchanged during the move. Tightening can turn missed alignment into rejected mail; loosening can hide failures. Use the [DNS card](../../email-auth-dns/SKILL.md) after the move settles.
- Some DNS APIs rotate a record's ID on update. Save the ID each change returns so you can identify the current record during rollback.

## What can and can't be undone

| Change | Reversible? | How |
| --- | --- | --- |
| Routing a slice to the destination | Yes | Point new messages back at the old ESP. Don't resend anything accepted by the destination. Keep its event route running for late events. |
| Caller deploy | Yes | Revert through the same review path. Old credentials stay live until decommission. |
| Destination DNS records | Yes | Leave them and the old records in place while either path needs them. If a sending domain or key was destroyed, reread the current domain and records; a DNS-only rollback cannot restore a lost key. |
| DMARC policy | Yes, slowly | Receivers cache it. Keep it unchanged during the move. |
| Suppression import | Don't | Keep imported records. Carry new opt-outs and complaints back to the old ESP before it sends again. |
| Rotated credential | No | Issue a new key to any caller you missed. Never restore the leaked one. |
| Mail sent | No | Only future routing changes. |
| Old ESP account closed | No | Export suppression history and event logs first. Keep the account through the approved rollback window. The email-marketing-bible runbook suggests 30 days. |
