# Suppressions: export, normalize, import

Read this before importing or sending on the new ESP. Missing a suppression can mean mailing someone who opted out, complained or hard-bounced.

## Rules

- Export from **every** provider that ever sent for this sender, including ones believed retired.
- Use the provider's suppression API or full suppression export, plus its explicit unsubscribe flag. Never rebuild suppressions from a subscriber export: it drops unsubscribed and removed contacts (email-marketing-bible, `references/deliverability.md` §8).
- Keep the raw exports and normalized file private. The destination may not preserve which provider or event produced the suppression.
- Import before the first real send, into the account or stream that will send. While both providers send, write new unsubscribes and complaints to one store that both send paths check.

## Per-provider export and mapping

The fixtures under `evals/fixtures/suppressions/` follow these shapes with synthetic data.

| Export type | Where it comes from | Field → normalized reason |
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

## Import and readback

Use the destination's format. Check whether the destination folds plus tags or changes reasons on import. Approve the exact target and counts, then read back the first batch and reconcile by reason and scope before sending. Never delete imported suppressions to make a rollback or a test pass.
