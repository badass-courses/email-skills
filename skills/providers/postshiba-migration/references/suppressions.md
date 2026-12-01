# Suppression import into PostShiba

Use only verified JSONL from the [core normalizer](../../../esp-migration/SKILL.md). Keep raw exports and normalized records privately: the destination's `email`, `reason`, `tenant_id` and `created_at` fields do not preserve your source provenance.

The formatter prints one request body per line for `POST /api/v1/teams/:team_id/suppressions/import`:

```json
{"emails":["a@example.com","b@example.com"],"reason":"unsubscribe","tenant_id":"<tenant id>"}
```

The fields come from PostShiba's suppressions API reference (read 2026-11-29). `emails` takes at most 10,000 addresses per body. `reason` is one of `bounce`, `spamreport`, `unsubscribe` or `manual`, and any other value returns 422 `invalid_reason`. `tenant_id` is optional and defaults to the team's default tenant. Existing rows are skipped and keep their reason. The response is `{"imported","existing","invalid"}`. Importing needs a Full access key, run from a script or the CLI, never deployed with the app.

**Send the reason, then read back.** The API reference and the suppressions dashboard guide agree: the optional `reason` sets an imported row's reason, and `manual` is only the default. The SES and Resend migration guides say imported rows get Manual because their example request sends no `reason`. *Docs, 2026-12-01.* Batch by reason and send it on every body. After the first body, list a few imported addresses and check their `reason`. Then compare per-reason counts against the normalizer's `by_reason`, allowing for `existing` rows. Reconcile with the [PostShiba suppression contract](../../postshiba/references/provider-truths.md).

**Plus tags collapse.** PostShiba matches case-insensitively and strips plus tags, so suppressing `name+tag@example.com` also blocks `name@example.com`. The normalizer warns and preserves the tag. Review the extra suppression before approving the import.

Never delete imported suppressions to make a rollback or a test pass. `bulk_delete` exists for the operator's deliberate corrections, not for migrations.
