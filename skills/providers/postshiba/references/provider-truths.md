# PostShiba provider truths

Generic facts about PostShiba as a provider, for any project that sends through it. Each truth ends with its source. "Docs" means the PostShiba docs page named, read 2026-11-29; [sources.md](sources.md) has the URLs. "Observed in one deployment" means one production integration saw it and upstream docs don't say it. Treat those as claims to recheck, not contracts.

PostShiba's API is beta. Recheck the page before an operation that depends on it.

## Account model

- **Team.** Owns API keys, clusters, network, templates and billing. A key works only for its own team; a team id in the path that doesn't match the key returns `404 team_mismatch`. *Docs: Managing API keys.*
- **Cluster.** A named sending environment with its own hourly and 24-hour capacity. Every send, SMTP credential and delivery event belongs to one cluster. Type is `transactional` or `bulk` (Marketing) and is locked after create. Sending needs `sending_ready: true`. *Docs: Clusters.*
- **Tenant.** A namespace under the team. Each extra tenant has its own sending domains, SMTP credentials, inboxes, suppression list and webhook endpoints. Suspending a tenant stops every domain on it. *Docs: Tenants.*
- **Default tenant.** Every team has one, slug `default`. The tenant list omits it; `GET /api/v1/tenants/:id` returns it. Fetch it by id when you compare tenant state. *Docs: Tenants API.*
- **Sending domain.** Belongs to exactly one tenant. Only that tenant's SMTP credentials can send as it. *Docs: Managing domains.*
- **Mailbox (inbox).** Hosted inboxes (`inbound.postshiba.com`) receive only and never work as `From` or `MAIL FROM`. Domain-bound inboxes take `host` on a sending domain. Live inboxes block domain deletion. *Docs: Receiving; upstream skill `postshiba-create-mailbox`.*

### The tenant selector

- REST sends take `tenant` as an id or slug. Omitted or blank means the default tenant. An unknown tenant is `422 invalid` with `field: tenant`. *Docs: Sending API.*
- The selector chooses scope; it does not narrow the key. A Send only key isn't tied to a tenant, so a leaked one can send as any tenant's verified domain. *Docs: Build an ESP.*
- Changing only the `From` address or the key is not a tenant change. A `From` host in another tenant returns `domain_unverified`, and the message says the host belongs to another tenant. *Docs: Sending API.*
- Set the selector in the deployed caller's real request body and check it there.
- `tenant_id` on a webhook event is always the PostShiba tenant slug. Put your own customer id in `unique_args` under another key. *Docs: Event types.*

### The account-wide primary domain

- The first domain you add becomes the account primary. Outbound mail from every other domain is also DKIM-signed with the primary. *Docs: Verified domains.*
- **Make primary** moves that second signature to another verified, unsuspended domain. `PATCH /api/v1/teams/:team_id/dkim_signing` with `sign_with_primary_domain: false` turns it off. *Docs: Managing domains.*
- A primary domain blocked its own deletion, and a separate tenant did not isolate an experiment on the primary. *Observed in one deployment.* Verify the replacement primary and approve that switch separately, before you delete the old one.

### API key scopes

| Scope | Can do | MCP tools |
| --- | --- | --- |
| Send only (default) | Send, including template sends, and `whoami`. Everything else returns `403 forbidden`. | `whoami`, `send_email`, `send_template_email`, `send_on_cluster` |
| Full access | Every `/api/v1` endpoint, including reading every tenant's events, issuing SMTP passwords, seeing webhook secrets, and changing domains, webhooks and suppressions | All |
| Support | Recipient lookup, analytics, status and suppressions | `whoami`, `lookup_recipient`, `get_analytics`, `get_status`, `destroy_suppression` |

- Scope is fixed at creation. To change it, create a new key and delete the old one. *Docs: Managing API keys.*
- Keep Full access in the one provisioning service or setup shell. Deploy Send only on the send path, one key per environment. Never put any key in browser or mobile code. *Docs: Managing API keys; Build an ESP.*
- A team admin can restrict keys and MCP by AS number or IP range. Requests from elsewhere get `403 network_not_allowed`. SMTP credentials are exempt from that policy. *Docs: Managing API keys.*
- Rate limits: REST sends are 300 a minute per key and 600 a minute per team (`429 rate_limited`). MCP allows 600 requests a minute per key. *Docs: Sending API; Connect MCP.*

## Account gates

- Until the team has production approval, sends go only to team member addresses, live inbox addresses and inbox forward-to addresses. Anything else returns `403 kyc_required`. A pending team can have one cluster. *Docs: Connect MCP; Clusters.*
- Cluster create with no payment method returns `403 payment_required`. Neither gate is an API or MCP action; stop and hand it to the account owner. *Upstream skill `postshiba-create-cluster`.*

## Domains

### Records

| Type | Host | Value | Needed for |
| --- | --- | --- | --- |
| CNAME | `{selector}._domainkey.{domain}` (selector `ps1` by default) | DKIM target from the domain response | Default DKIM |
| TXT | `{selector}._domainkey.{domain}` | `dkim_txt` from the response | Imported or own DKIM key (`dkim_manual: true`), instead of the CNAME |
| CNAME | `rp.{domain}` | Return-path target from the response | Return-path (MAIL FROM) |
| TXT | `_dmarc.{domain}` | `v=DMARC1; p=none;` suggested | Optional. An organizational-domain record also counts |

*Docs: Add and verify a domain; Verified domains.* DMARC policy is the email-auth-dns skill's job.

- Most DNS hosts want the name without the zone: `rp.mail` for `mail.example.com` in the `example.com` zone. *Docs: Add and verify a domain.*
- The return-path CNAME may chain through a zone you control, up to 8 hops. *Docs: Return-path.*
- On Cloudflare, mail CNAMEs must stay DNS-only, not proxied. *Docs: Managing domains.*
- PostShiba owns MAIL FROM. A `Return-Path` header on a send is ignored. *Docs: Return-path.*

### Verification

- Default DKIM can send once `dkim_status` and `return_path_status` are both `verified`. With an imported key, `dkim_status: verified` is enough. Until `rp.` verifies, bounces land on PostShiba's zone. *Docs: Managing domains; Return-path.*
- `sending_allowed` on the domain response is PostShiba's own summary. The CLI's `doctor` uses the two statuses instead. *Docs: Sending domains API; CLI `src/render.js`.*
- After **Check DNS**, PostShiba re-checks after 30 seconds, 2 minutes and 5 minutes, then every 5 minutes. A send from a pending domain also triggers a check. *Docs: Add and verify a domain.*
- Don't call verify until whoever owns the zone confirms the records are published. *Upstream skills `postshiba-first-send`, `postshiba-send-from-domain`.*
- Read the authoritative nameservers and the DNS host's API. A recursive cache or a green watch doesn't prove propagation. *Observed in one deployment.*

### Changes that break sending

- **Refresh keys** issues a new keypair and sets `dkim_status` back to `pending`. **Edit DKIM** (selector, own TXT, import) does the same. Both break authentication until the new record verifies. Don't refresh during an import. *Docs: Managing domains; upstream skill `postshiba-import-dkim`.*
- A suspended domain or tenant can't send even with passing DNS: REST returns `403 domain_suspended`, SMTP and inject return `550`. *Docs: Verified domains.*
- PostShiba pauses a domain listed on the Spamhaus DBL, and pauses one when 10% or more of its last 3 hours bounced as unknown recipients (for domains sending at least 3,000 in that window). `suspended_reason` says which. *Docs: Managing domains.*
- **Flush queue** drops every queued message for the domain, plus anything sent in the next 5 minutes. It cannot be undone. Never flush as a diagnostic. *Docs: Managing domains.*

### Moving a domain between tenants

Running a tenant-to-tenant move is outside this pack. These are the provider facts for the move endpoint.

- **Documented path:** `POST /api/v1/sending_domains/:id/move` with `tenant_id`. Afterwards only the new tenant's credentials can send from the domain. Its inboxes move with it, and the old tenant's suppressions are copied to the new tenant in the background. *Docs: Sending domains API, 2026-11-29.* The documented move response is a full domain record with `dkim_status`, `return_path_status` and `dmarc_status` all `pending` and `sending_allowed: false`, so expect to re-verify before the domain sends again. Its `dkim_cname_target` embeds the domain id. The docs still don't say whether the id itself survives a move, so read the domain back, compare `dkim_cname_target` and `return_path_target` with the published records, and wait for verification. *Docs: Sending domains API, 2026-12-01.*
- **Delete and recreate:** before the move endpoint was documented, one deployment moved domains by deleting and recreating them with an explicit `tenant_id`. The domain id and generated DKIM target changed, so the zone needed new records. *Observed in one deployment.* Suppressions live on the tenant, not the domain, so a recreate in another tenant starts with that tenant's list only. Copy the floor add-only before sending.
- Deleting a tenant moves its domains and inboxes to `destination_tenant_id`, or to the default tenant, and deletes its SMTP users. That is not a move: the credentials are gone. *Docs: Tenants API.*
- Domain PATCH changes DKIM settings, not the tenant. *Docs: Sending domains API.*

### DNS host record ids

Some DNS APIs rotate a record's id when you update it in place. Others keep it stable. Save the id each update returns and use that for the next change or rollback. Preserve the name, type, TTL and every unrelated record. *Observed in one deployment.*

## Credentials and send paths

| | SMTP | HTTP inject | REST |
| --- | --- | --- | --- |
| Endpoint | Cluster SMTP host, port 587, STARTTLS, AUTH PLAIN | `POST {http_endpoint}/api/inject/v1` | `POST /api/v1/emails`, or `POST /api/v1/teams/:team/clusters/:cluster/sends` |
| Auth | SMTP username and password | The same pair as HTTP Basic | API key as Bearer |
| Body | Your MIME | Raw MIME or JSON parts | JSON; PostShiba composes |
| Templates | No | No | Yes |
| At the cluster cap | Waits in queue | `429` hourly or daily limit | `429 throttled` |
| Fits | Existing mail libraries, high volume, self-hosted list tools | High volume from code without SMTP | Lower-volume transactional mail and templates |

*Docs: Choose a send path.* All three use the same clusters, suppressions and firewall, and emit the same events.

- An SMTP credential belongs to one cluster and one tenant (default when you omit `tenant_id`). The password appears once, on create. *Docs: SMTP credentials API.*
- REST sending needs a live credential for the selected tenant too. `POST /emails` picks the `X-Capsule-Cluster-Id` cluster, else a sending-ready cluster with a live credential for the tenant, else the first sending-ready cluster. `/sends` uses the cluster in its path. A verified domain plus a valid key can still return `403 credential_missing`. *Docs: Sending API; Tenants.*
- Cluster create issues a default SMTP user and hides its password. Don't try to recover it; issue a new credential. *Docs: Connect MCP.*
- The credential API creates, disables (`DELETE`) and enables. It has no list or inventory GET. *Docs: SMTP credentials API; MCP registry.* So an empty UI or a 404 means the inventory is **unknown**, not empty. Reuse a known live credential. If the inventory stays unknown, get a ruling before you create another, and record tenant, cluster, credential id and why. Issuance proves issuance, not delivery. *Operator judgment, from one deployment.*
- Retrying safely: `/emails` takes no `Idempotency-Key`; `/sends` does, for 24 hours. A timed-out keyed request returns `409 idempotency_outcome_unknown` and sends nothing again. `502 inject_timeout_unknown` means the message may have queued. A timeout never proves no send. Bulk sends (`/emails/bulk`) have no key; set `reference` and check `GET /emails/bulk` before you retry. *Docs: Sending API.*
- Test the exact deployed endpoint and body, not a convenient substitute. `/emails` and `/sends` pick clusters differently. *Observed in one deployment; consistent with the Sending API.*
- Sandbox: `/sends` with `sandbox: true` runs every gate and returns `200` with `queued: false`. `send_email` has no sandbox mode. *Docs: Sending API; upstream skill `postshiba-send-test-email`.*
- Per-message IP and pool pins: `X-Capsule-Ip` and `X-Capsule-Pool` (SMTP header, inject `content.headers`, or REST `headers`). An unknown or unattached pool is refused and never falls back. *Docs: Sending API.*

### Unsubscribe headers

- On a bulk cluster, a message with exactly one recipient and neither `List-Unsubscribe` nor `List-Unsubscribe-Post` gets both from PostShiba. Supplying either header stops both defaults. Transactional clusters never add them. *Docs: How do recipients unsubscribe?*
- If you own unsubscribe, send the complete pair, with `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058).
- The provider's unsubscribe URL token may encode the recipient. Don't decode, log or persist it. *Observed in one deployment.*

## Suppressions

- Rows are unique per team and tenant. Each tenant has its own list. *Docs: How to manage suppressions.*
- Matching is case-insensitive and ignores plus tags: `user+promo@example.com` matches `user@example.com`. A suppression for a tagged test address therefore blocks the base mailbox too. Never let an owned plus-address bounce or unsubscribe during a test. *Docs: Suppressions API; the test consequence observed in one deployment.*
- Hard bounces, spam reports and one-click unsubscribes add rows automatically, on the tenant that sent. Soft failures and `expired` bounces don't. *Docs: Email bounces.*
- A send skips suppressed recipients, lists them in `suppressed`, and records a `dropped` event with reason `suppressed`. If every recipient is suppressed, it returns `200` with `queued: false`. *Docs: How to manage suppressions.*
- No header or per-send option bypasses the list. The only switch is the tenant setting `suppress_hard_bounces: false`, meant for a separate verification tenant only. Spam reports and unsubscribes still suppress there. *Docs: Tenants.*
- **Import:** `POST /api/v1/teams/:team_id/suppressions/import`. Import before the first send. *Docs: Suppressions API; How to manage suppressions.*
  - JSON body fields: `emails` (array of addresses, at most 10,000), optional `reason`, optional `tenant_id` (default tenant when omitted). Unlike single add, the body is not wrapped.
  - `reason` is `bounce`, `spamreport`, `unsubscribe` or `manual` (the default). Anything else returns `422 invalid_reason`.
  - A CSV file is also accepted: a column named `email`, `address` or `recipient`, or one address per line. The dashboard caps a file at 10,000 addresses and 2 MB.
  - A CSV `reason` column sets each row's reason and wins over `reason`. It also reads other providers' export names, such as `bounces`, `spam reports`, `global unsubscribes` and `invalid emails`. The dashboard spells spam report `spam report`. A blank or unrecognized value falls back to `reason`.
  - Response: `{imported, existing, invalid}`. Existing rows are skipped and keep their reason.
- **Add one:** `POST /api/v1/teams/:team_id/suppressions` with `{"suppression": {"email", "tenant_id"?}}`. Reason is always `manual`. *Docs: Suppressions API.*
- **List:** id-ascending pages, `limit` up to 1,000, next page via `after`. There is no tenant filter; filter by `tenant_id` yourself. Paginate to the end. *Docs: Suppressions API; Build an ESP.*
- **Delete:** `DELETE /api/v1/suppressions/:id` takes a suppression id, not an address. `bulk_delete` takes `emails`, `reason` or both (one is required), optional `tenant_id` (omit it and every tenant matches) and `before`. It removes up to 10,000 rows per call and returns `more`. Remove an address only when the recipient asked for mail again. *Docs: Suppressions API; How to manage suppressions.*
- Events from a deleted domain can carry a null domain id. Attribute them by tenant, sender, reason and time, not an invented id. *Observed in one deployment.*

## Webhooks

- **Kinds emitted (seven):** `processed`, `delivered`, `deferred`, `bounce` (`type` is `bounce` or `blocked`), `dropped`, `spamreport`, `unsubscribe`. `open`, `click`, `group_unsubscribe` and `group_resubscribe` are accepted in settings for SendGrid compatibility but never emitted. *Docs: Event types.*
- An endpoint keeps the event types it was saved with. One created before `unsubscribe` existed lacks it until someone ticks it. *Docs: Event types.*
- **Scope:** team (omit both ids), one cluster (`cluster_id`) or one tenant (`tenant_id`). Set one or neither. Check that every sending tenant is covered. *Docs: Webhooks API.*
- **Signing:** `X-Capsule-Signature` is `sha256=` plus hex HMAC-SHA256 of `{X-Capsule-Timestamp}.{raw body}`. Verify the raw bytes in constant time before you parse. The secret is returned on create and on show to Admins, never on list. MCP redacts it. *Docs: Verify webhook requests; Connect MCP.*
- **Retries:** up to six attempts over about 30 to 35 hours, then dead. Replays are dashboard-only. After 8 consecutive failures the endpoint is `down` and new events queue. Dedupe on `sg_event_id`. *Docs: Retries and replays.*
- PostShiba sends no health checks. A HEAD probe or a reachable URL proves nothing about routing. *Docs: Managing webhooks.*

### Proving a webhook is routed

1. The endpoint exists, is enabled, and its scope covers the sending tenant and cluster.
2. Its event types include at least `bounce`, `dropped`, `spamreport` and `unsubscribe`, the events that change who you may mail.
3. Its status is `up`, not `down`.
4. Your receiver verified the signature on a delivered event. `send_test` posts a signed sample (`"test": true`, header `X-Capsule-Test: 1`), which proves the route and the signature. A real `processed` then `delivered` for a test send also proves the event reaches your consumer. *Docs: Managing webhooks; Build an ESP.*
5. A 2xx from your receiver proves routing, not that your consumer acted on the event. Check the consumer's own record. *Observed in one deployment.*

## Shield (ShieldShiba) signup protection

Generic only.

- **Keys.** Each site has a public site key (`ss_pk_` prefix) for the HTML and a secret key (`ss_sk_` prefix) for the server. `secret_key` comes back on create, on `rotate_secret`, and on show to Admins; list and update omit it. Rotation kills the old secret at once, so read an existing secret rather than rotating to discover it. *Docs: ShieldShiba API; Protect sign-ups guide.*
- **Widget host.** The guide embeds `https://postshiba.com/shield/v1/widget.js`. On 2026-11-29 that URL answered `308` to `https://www.postshiba.com/shield/v1/widget.js` (read-only HEAD). Load the final www URL. *Checked 2026-11-29.* The widget derived its API origin from its own script URL, and a CSP that blocked the redirected script left the widget silently absent. Allow both `https://postshiba.com` and `https://www.postshiba.com` in `script-src` and `connect-src`. *Observed in one deployment.*
- **Key placement.** Only the site key goes to the browser. Check that it reaches the built client bundle, not just server config. One deployment shipped with the key missing from the build and rendered no widget. *Observed in one deployment.*
- **Server verify.** `POST https://app.postshiba.com/shield/v1/verify` with `{secret, token, email}`. No API key. Accept only `success: true` and `verdict: good_boy`. Tokens are single-use and expire after 5 minutes. `401 invalid_secret` and `422 invalid_token` (missing, used, expired, or bound to another email) are both failures. Fail closed. *Docs: Protect sign-ups guide.*
- **Email binding.** The token is bound to the email the visitor typed, and verify returns a normalized `email`. Don't loosen your own address check to make a test pass. How normalization treats plus tags is undocumented. *Docs: Protect sign-ups guide.*
- **Hostnames and testing.** Allowed hostnames include their subdomains. There's no test token. A staging host that isn't allowed can't produce a positive. Your own browser tests look automated; allowlist the runner's IP instead of widening hostnames. *Docs: Protect sign-ups guide; the staging consequence observed in one deployment.*
- **Never show reasons to the visitor.** The widget already tells VPN and free-mail visitors what to do. *Docs: Protect sign-ups guide.*
- **Timeouts.** One end-to-end signup confirmation took about seven seconds from submit to the email's `Date` header. *Observed in one deployment; one sample, not an SLA.* Give the caller at least a 15 to 20 second timeout, and retry an uncertain result with the same idempotency key.

## Warm-up and IP pools

See [warmup-and-pools.md](warmup-and-pools.md).

## Agent tooling

See [agent-tooling.md](agent-tooling.md).
