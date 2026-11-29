# Triggers: input shape, defaults and their sources

`scripts/check-triggers.mjs` reads one JSON document and fires triggers. Override any default in `params`.

## Input

```json
{
  "generated_at": "2026-11-29T18:00:00Z",
  "known_signatures": ["bad_recipient|5.1.1|", "mailbox_full|"],
  "params": { "hard_bounce_rate_line": 0.02 },
  "providers": {
    "gmail.com": {
      "pri_median": 1.0,
      "last_hour": { "attempted": 1000, "accepted": 990, "deferred": 10, "hard_bounced": 2 },
      "last_24h": { "attempted": 20000, "accepted": 19900, "deferred": 200, "hard_bounced": 40, "clicked_unique": 600, "complained": 0 },
      "reasons": [{ "line": "550 5.1.1 ... does not exist", "count": 30 }]
    }
  },
  "sends": [{ "id": "send-a", "attempted": 30000, "hard_bounced": 120 }],
  "postmaster": { "gmail": { "date": "2026-11-28", "spam_rate": 0.0004, "deliverability_reason": "USER_FEEDBACK_POSITIVE", "needs_work": [] } }
}
```

- `known_signatures` are prefixes of classifier signatures (`class|code|normalized text`). A short prefix (`mailbox_full|`) accepts a whole class; a long one accepts one reason. Keep the sender's benign list here, in its own runbook.
- `last_24h` includes the last hour. The deferral baseline is the other 23 hours.
- `pri_median` is the provider's own median index across recent sends. Without it the index is UNKNOWN.

## Triggers and defaults

| Trigger | Fires when | Default | Source |
| --- | --- | --- | --- |
| `new_reason_class` | a 4xx reason whose class isn't in the known list | watching; needs the operator for `block_reputation`, `auth_failure`, `policy_content` | brief |
| `new_5xx` | any 5xx reason not in the known list | watching for `bad_recipient`, `mailbox_full`; needs the operator otherwise | brief |
| `new_reason` | a new wording inside a known class at 4xx | benign, listed | brief |
| `deferral_spike` | last-hour deferral rate ≥ max(`deferral_rate_floor`, baseline × `deferral_spike_factor`) with ≥ `deferral_min_attempted` attempts | floor 10%, factor 3, minimum 100 | floor: the line observed in one deployment. Factor and minimum: starting construction |
| `gmail_spam_rate` | Postmaster `spam_rate` ≥ `gmail_spam_rate_line` | 0.10%, ceiling named at 0.30% | Google, *Email sender guidelines* (support.google.com/a/answer/81126, opened 2026-11-29): "Keep spam rates reported in Postmaster Tools below 0.10% and avoid ever reaching a spam rate of 0.30% or higher." |
| `postmaster_verdict` | `deliverability_reason` is `SPAM_RATE_HIGH`, `USER_FEEDBACK_NEGATIVE`, `SENDER_NOT_COMPLIANT` or `SMTP_ERRORS_HIGH` | needs the operator | Google Postmaster Tools API v2 reference (opened 2026-11-29) |
| `postmaster_compliance` | any compliance row is `NEEDS_WORK` | watching | same |
| `fbl_complaint_rate` | non-Gmail `complained / accepted` over 24 h ≥ `fbl_complaint_rate_line` | 0.10% | Google's hold line borrowed; Yahoo publishes 0.3% as its ceiling (senders.yahooinc.com/best-practices, via chappie's pin). FBLs undercount complaints. |
| `hard_bounce_rate` | a send's `hard_bounced / attempted` ≥ `hard_bounce_rate_line`, with ≥ `send_min_attempted` | 2%, minimum 200 | no receiver publishes one. 2% was the pause line observed in one deployment. Set your own from history |
| `pri_drop` | index < `pri_median` × `pri_drop_ratio`, with ≥ `pri_min_accepted` accepted | 0.7, minimum 500 | method from `808enzo/chappie`; ratio and minimum are starting construction |

"Starting construction" means no standard or receiver publishes the number. Replace it with the sender's own median and spread once two full program cycles exist.

## Blind spots (UNKNOWN)

- no per-provider events at all;
- traffic to Gmail with no Postmaster row, a row older than `postmaster_max_age_days` (default 3), or a row with no spam rate;
- a deferral rate over the floor on a sample under the minimum;
- a provider index with no own median.

## Status and exit

| Status | Exit | Meaning |
| --- | --- | --- |
| `green` | 0 | nothing fired above benign, nothing blind |
| `watching` / `unknown` | 1 | something to watch, or a blind spot |
| `needs_operator` | 2 | a trigger that justifies asking the operator to pause or change something |

`blind_spots` counts UNKNOWN lines even when the status is `watching`. `cross_check` names the most serious trigger's example line to confirm against a second source.
