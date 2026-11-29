# Inventory

Read this when building the inventory. The inventory is the input to `scripts/plan.mjs`. Every field you can't fill becomes a blocker, which is the point.

## What to find

**Sending domains and streams.** For each From host: which ESP sends it, transactional or bulk, current DMARC policy, the old ESP's DKIM selector and return-path host, and any tracking-domain CNAME (`links.`, `click.`, `email.`) pointing at the old ESP. Check whether the destination verifies each exact host or covers subdomains.

**Callers.** Everything that sends mail *or writes contacts*, on every provider, including the ones believed retired. Search code, env and automation configs:

```sh
rg -n -i 'resend|loops|postmark|sendgrid|mailgun|sparkpost|mandrill|client-sesv2|client-ses|nodemailer|smtp\.' --glob '!node_modules'
rg -n -i '(RESEND|LOOPS|POSTMARK|SENDGRID|MAILGUN|SES|SMTP)_[A-Z_]*(KEY|TOKEN|SECRET|PASS|HOST)'
```

Then check deployed env vars, signup forms, payment webhooks (purchase → tag or contact writes), CRM syncs and no-code automations. In one deployment we observed a provider the owner believed retired still receiving signups and buyer writes from three code paths. A caller that writes contacts to the old ESP after cutover splits the list and its consent record.

Give each caller a `disposition`: `repoint`, `remove`, or `keep-until-decommission`.

**Webhooks.** Each old ESP webhook, its consumer, and what that consumer does with each event kind. Map the destination's events to each consumer. Replace triggers for any event types the new ESP doesn't emit.

**Assets.** Images and files hotlinked from the old ESP's CDN in templates, broadcasts and archived sends. They break when the account closes, and some old-ESP CDNs serve them with the wrong `content-type`. `presend-and-list-hygiene` checks this per message.

**Credentials.** Every old API key and SMTP login: where it lives, its scope, and whether it ever leaked into a repo, its history, a client bundle or a ticket. A leaked key keeps working after the move unless you rotate or revoke it.

**Suppressions.** Per provider: whether you have exported them, from which source (suppression API, full suppression export, or the contact export's explicit unsubscribe flag), and whether you paginated to the end.

## Inventory JSON

All fields are optional; a missing field shows up as a blocker or warning in the plan. Use example values in shared files.

```json
{
  "sender": "example.com",
  "now": "2027-01-15T00:00:00Z",
  "launch_windows": [{ "name": "winter launch", "start": "2026-12-01T00:00:00Z", "end": "2026-12-21T00:00:00Z" }],
  "telemetry": { "old_esp_events": true, "dmarc_rua": true, "postmaster": true },
  "old_providers": [
    { "name": "resend", "suppressions_exported": true, "export_source": "suppressions_api", "export_complete": true }
  ],
  "suppressions": { "normalized": true, "imported": false, "readback_verified": false, "shared_optout_store": true },
  "destination": { "send_ready": true, "events_routed": false },
  "domains": [
    { "name": "mail.example.com", "streams": ["transactional"], "dmarc_policy": "quarantine",
      "dmarc_policy_planned": "quarantine", "new_dkim_bits": 2048, "dkim_import_old_key": false,
      "dns_collision": false, "tracking_domain_on_old_esp": null }
  ],
  "order": { "first": "transactional", "reason": null },
  "callers": [{ "id": "signup-form", "kind": "contact-writer", "provider": "loops", "status": "stale", "disposition": "remove" }],
  "webhooks": [{ "provider": "resend", "consumer": "bounce-handler", "replacement": "destination-delivery-webhook" }],
  "assets": [{ "host": "cdn.old-esp.example", "count": 6, "on_old_esp_cdn": true }],
  "credentials": [{ "provider": "loops", "location": "repo history", "leaked": true, "rotated": false }],
  "warmup": { "engaged_cohort_defined": true },
  "rollback_window_days": 30
}
```

`export_source` is `subscriber_export` only to record a mistake: the plan blocks on it. `now` pins the clock for reproducible plans. Omit it to use the current time.

`destination.send_ready` means the provider, intended identity, caller and recipient path are proved. Set `destination.events_routed` only after a live delivery event reaches its consumer. Use your provider's card if one exists for supporting evidence. `domains[].new_dkim_bits` is the RSA key size; check non-RSA keys against the [DKIM reference](../../email-auth-dns/references/dkim.md). `dns_collision` is true when the destination's DKIM or return-path record conflicts with a record still needed by the old ESP.

## Blocker codes

`launch_window`, `no_old_esp_events`, `no_dmarc_rua`, `no_caller_inventory`, `caller_without_disposition`, `stale_caller`, `leaked_credential`, `no_old_providers`, `suppressions_not_exported`, `subscriber_export`, `export_incomplete`, `suppressions_not_normalized`, `suppressions_not_imported`, `suppressions_not_verified`, `destination_not_ready`, `events_not_routed`, `no_domains`, `dkim_key_reused`, `dkim_weak`, `dns_collision`, `dmarc_changed_during_move`, `order_without_reason`, `webhook_unreplaced`, `no_engaged_cohort`, `assets_on_old_cdn`, `caller_still_on_old_esp`, `no_rollback_window`.

Warnings: `no_postmaster`, `no_shared_optout_store`, `dkim_bits_unknown`, `tracking_domain`.
