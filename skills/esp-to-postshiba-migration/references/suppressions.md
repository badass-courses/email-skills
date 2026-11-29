# Suppressions: export, normalize, import

Read this at step 4. Every address you miss becomes a bounce, a complaint or a consent violation on a cluster with no reputation yet (PostShiba migration guides, read 2026-11-29).

## Rules

- Export from **every** provider that ever sent for this sender, including ones believed retired.
- Use the provider's suppression API or full suppression export, plus its explicit unsubscribe flag. Never rebuild suppressions from a subscriber export: it drops unsubscribed and removed contacts (email-marketing-bible, `references/deliverability.md` §8).
- Keep the raw exports privately. PostShiba's suppression row has `email`, `reason`, `tenant_id` and `created_at`, so the provenance (which provider, which origin, when) lives only in your normalized file.
- Import before the first real send, into the tenant that will send. While both providers send, write new unsubscribes and complaints to one store that both send paths check.

## Per-provider export and mapping

The fixtures under `evals/fixtures/suppressions/` follow these shapes with synthetic data.

| Export type | Where it comes from | Field → PostShiba reason |
| --- | --- | --- |
| `resend-suppressions` | `GET /suppressions` (paginate with `after`), or the dashboard CSV | `origin`: `bounce` → bounce, `complaint` → spamreport, `manual` → manual. Keep `source_id` (the email that caused it). |
| `resend-contacts` | `GET /contacts` | `unsubscribed: true` → unsubscribe. `false` rows are contacts, not suppressions. |
| `ses-suppressed-destinations` | SESv2 `ListSuppressedDestinations`, per Region | `Reason`: `BOUNCE` → bounce, `COMPLAINT` → spamreport. `LastUpdateTime` is a last update, not a first sighting. SES keeps no unsubscribes here; get them from your own store or a contact list. |
| `postmark-suppressions-dump` | `GET /message-streams/{stream}/suppressions/dump`, **per stream** | `HardBounce` → bounce, `SpamComplaint` → spamreport. `ManualSuppression` with `Origin: Recipient` (an unsubscribe link) → unsubscribe. With `Customer` or `Admin` → manual. Dump every stream. |
| `loops-contacts-csv` | Audience → Download (all contacts, no filter) | `Subscribed` = `false` → unsubscribe. A CSV without a `Subscribed` column is refused as a subscriber export. Loops' flag covers campaigns and workflows; it does not block transactional mail. |
| `loops-suppression-check` | `GET /v1/contacts/suppression?email=` per contact, saved as JSON Lines | `isSuppressed: true` → manual, because Loops doesn't say why. Loops documents no bulk suppression export. |
| `suppression-csv` | Any other ESP's suppression export with `email`/`address`/`recipient` and `reason` columns | Reason words such as "global unsubscribes", "spam reports", "bounces", "invalid emails", "manual". Soft bounces are skipped with a warning. Anything unrecognized exits 2. |

Detection is by shape. When a file is ambiguous, the script stops and asks for a prefix: `resend-suppressions:path.json`.

## Merging

One record per lowercased address: `{address, reason, source, first_seen, provenance[]}`. When sources disagree, the strongest reason wins:

`spamreport` > `unsubscribe` > `bounce` > `manual`

The order follows the harm of lifting the suppression by mistake later. A complaint or a withdrawn consent must never be lifted without the person's new consent. A bounce might clear once the mailbox exists again. `first_seen` is the earliest time any source gives. Every contributing row stays in `provenance`.

The script exits 2 and prints nothing on stdout for an unknown file type, an unclassifiable row, an invalid address, or a subscriber export. A partial list can't be piped into an import. Exit 1 flags warnings to read before importing: skipped soft bounces, no unsubscribe source among the inputs, and plus-addressed rows.

## PostShiba import shape

`--format postshiba` prints one request body per line for `POST /api/v1/teams/:team_id/suppressions/import`:

```json
{"emails":["a@example.com","b@example.com"],"reason":"unsubscribe","tenant_id":"<tenant id>"}
```

The fields come from PostShiba's suppressions API reference (read 2026-11-29). `emails` takes at most 10,000 addresses per body. `reason` is one of `bounce`, `spamreport`, `unsubscribe` or `manual`, and any other value returns 422 `invalid_reason`. `tenant_id` is optional and defaults to the team's default tenant. Existing rows are skipped and keep their reason. The response is `{"imported","existing","invalid"}`. Importing needs a Full access key, run from a script or the CLI, never deployed with the app.

**The docs disagree, so read back.** The SES and Resend migration guides say imported rows get reason Manual. The API reference says the optional `reason` sets it. After the first body, list a few imported addresses and check their `reason`. Then compare per-reason counts against the normalizer's `by_reason`, allowing for `existing` rows. `postshiba-ops` owns this contract ([`postshiba-ops/references/provider-truths.md`](../../postshiba-ops/references/provider-truths.md)); reconcile with it.

**Plus tags collapse.** PostShiba matches case-insensitively and strips plus tags, so suppressing `name+tag@example.com` also blocks `name@example.com`. That is the safe direction, so the script warns rather than strips.

Never delete imported suppressions to make a rollback or a test pass. `bulk_delete` exists for the operator's deliberate corrections, not for migrations.
