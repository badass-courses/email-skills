# Readiness: the five lines and the inventory

`scripts/readiness.mjs` reads a sender inventory and grades five separate lines. Each is `pass`, `warn`, `fail` or `unknown`. A missing section is `unknown`. Blind is unknown, never green. Ready means all five pass.

## The five lines

| Line | Proves | Built from |
| --- | --- | --- |
| **provider verified** | PostShiba will accept this sender: a ready cluster, the From domain verified in the sender's tenant, a live credential for that tenant and cluster, suppressions imported when migrating, warm-up state known | `get_cluster`, `list_sending_domains` (or `postshiba sending-domains list --json`), your own credential records, suppression import receipts, `list_network` |
| **caller verified** | The *deployed* caller sends the right body to the right endpoint with the right key scope | One test send from the deployed code path, sandbox or live, with its request body and result recorded |
| **recipient verified** | An owned address received the message, DKIM-signed and aligned | The owned mailbox's own authentication results, not a sender-written `Authentication-Results` header in the raw message |
| **webhook routed** | An enabled endpoint covers this tenant and cluster, subscribes to the events that change who you may mail, and a signed event reached your consumer | `list_webhook_endpoints`, the receiver's log of a verified signature, the consumer's record of the event |
| **post-check** | Whatever you said you'd check after the first real send, checked | Your own post-send check: events, bounces, complaints for that send |

Arrival proves arrival, not inbox placement. Placement and reputation are the deliverability-telemetry skill's job.

## Inventory shape

All fields are optional; anything absent grades as `unknown`. Use example values in shared files. Never put keys, passwords, secrets or real recipient addresses in the inventory.

```json
{
  "sender": {
    "tenant": "default",
    "from_domain": "mail.example.com",
    "cluster_id": "ClusterA",
    "send_path": "rest",
    "endpoint": "/api/v1/emails",
    "migrating_from_esp": false
  },
  "account": { "production_approved": true },
  "cluster": { "id": "ClusterA", "sending_ready": true, "classification": "transactional" },
  "domains": [
    { "name": "mail.example.com", "tenant": "default", "dkim_status": "verified", "return_path_status": "verified",
      "dkim_manual": false, "suspended": false, "suspended_reason": null }
  ],
  "credentials": { "inventory": "known", "items": [ { "tenant": "default", "cluster_id": "ClusterA", "state": "live" } ] },
  "caller": { "tested_at": "2026-11-29T18:00:00Z", "endpoint": "/api/v1/emails", "tenant_in_body": null,
              "key_scope": "send_only", "result": "queued" },
  "recipient": { "checked_at": "2026-11-29T18:02:00Z", "owned": true, "received": true, "dkim": "pass", "dkim_domain_aligned": true },
  "webhooks": [
    { "id": "Hook1", "scope": "team", "enabled": true, "status": "up",
      "event_types": ["processed", "delivered", "deferred", "bounce", "dropped", "spamreport", "unsubscribe"],
      "signature_verified": true, "proof": "real_event" }
  ],
  "suppressions": { "imported": null, "reasons_preserved": null },
  "warmup": { "ip": "shared", "state": null, "warmup_hold": null },
  "post_check": { "passed": null, "checked_at": null, "what": null }
}
```

Field notes:

- `sender.tenant`: the slug or id the deployed body sends as. Absent means `default`. `caller.tenant_in_body: null` means the body omits `tenant`, which also means default.
- `credentials.inventory`: `unknown` when you can't list credentials. The API has none, so this is the usual state unless you recorded each issuance. It grades `warn`, not `fail`.
- `caller.result`: `queued` (live send accepted), `sandbox_ok` (`queued: false` from a sandbox), or `error` with `error` holding the provider's `error` code.
- `caller.key_scope`: `send_only`, `full_access` or `support`.
- `webhooks[].scope`: `team`, `cluster` (with `cluster_id`) or `tenant` (with `tenant_id`, matched against `sender.tenant`).
- `webhooks[].proof`: `real_event` (a real event reached the consumer), `send_test` (only the signed sample did) or `none`.
- `warmup.ip`: `shared` or `dedicated`. `state`: `warming` or `active`.

## Grading rules

- **Fail** when the provider would refuse: cluster not ready, From domain missing or in another tenant, DKIM not verified, default-DKIM return-path not verified, domain suspended, no live credential in a known inventory, or a migrating sender without imported suppressions.
- **Warn** when it would send but something is off: unknown credential inventory, imported DKIM with `rp.` pending, a warming dedicated IP or a warm-up hold, an unapproved account, a Full access key on the send path, a sandbox-only caller test, or a webhook proven only by `send_test`.
- **Webhooks:** among covering endpoints, the best one grades the line. Missing any of `bounce`, `dropped`, `spamreport` or `unsubscribe`, `down` status, an unverified signature, or no proof fails it.
- Exit `0` only when every line passes; `2` when any fails; `1` otherwise.
