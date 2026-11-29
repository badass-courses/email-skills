# List import and hygiene

**Owner:** [presend-and-list-hygiene](../../presend-and-list-hygiene/SKILL.md), [esp-migration](../../esp-migration/SKILL.md)

**Principles:** [principle-consent-is-the-list](../../principle-consent-is-the-list/SKILL.md), [principle-engagement-over-volume](../../principle-engagement-over-volume/SKILL.md), [principle-complaints-are-the-loudest-signal](../../principle-complaints-are-the-loudest-signal/SKILL.md)

1. Identify the list, message types, regions and opt-in evidence. Hold ambiguous or unconfirmed contacts. For signup protection, use your provider's card if one exists; do not expose credentials or change settings without exact approval.
2. Read opt-outs, complaints, hard bounces and manual suppressions from the suppression API or a full export. Use [audience and hygiene](../../presend-and-list-hygiene/references/audience-and-hygiene.md) for exclusions and reason handling. A subscriber export is never a suppression source. For supported suppression exports, run `node skills/esp-migration/scripts/normalize-suppressions.mjs suppression-export.csv` and reconcile the per-reason totals privately. Use [Move to a new ESP](move-to-a-new-esp.md) for an actual provider move.
3. Build a proposed segment net of exclusions; run `node skills/presend-and-list-hygiene/scripts/wave-plan.mjs segment.json` to expose missing counts, held contacts and dubious signals. A wave plan does not authorize a send.
4. Show the exact target list or tenant, counts by reason and proposed additions, holds or suppressions. Apply only the exact approved changes; read the rows and counts back, and verify suppressions still apply at send time. Never remove a complaint suppression just because a later import includes that contact.

**Reply:** Report consent provenance, before and after counts by reason, held contacts, and approval or readback status; omit addresses and tokens. Cite the principles that changed a choice, only after reading their leaves: `principle-consent-is-the-list`, `principle-engagement-over-volume`, `principle-complaints-are-the-loudest-signal`.
