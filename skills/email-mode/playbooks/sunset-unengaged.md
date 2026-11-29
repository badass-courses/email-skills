# Sunset unengaged

**Owner:** [presend-and-list-hygiene](../../presend-and-list-hygiene/SKILL.md)

**Principles:** [principle-engagement-over-volume](../../principle-engagement-over-volume/SKILL.md), [principle-consent-is-the-list](../../principle-consent-is-the-list/SKILL.md), [principle-sends-are-irreversible](../../principle-sends-are-irreversible/SKILL.md)

1. Confirm the marketing scope and consent history. Pull click-based cohorts and actual ESP suppressions; exclude complaints, hard bounces, opt-outs and unconfirmed contacts from any re-engagement proposal. Do not infer interest from opens or zero bounces.
2. Use the dated engagement tiers and [sunset rule](../../presend-and-list-hygiene/references/audience-and-hygiene.md#sunset-rule). Run `node skills/presend-and-list-hygiene/scripts/wave-plan.mjs segment.json` to see which cohorts are held. Propose a re-engagement send only to the lapsed tier, never a regular broadcast. Keep sunset records rather than deleting them so imports don't revive them.
3. Show the exact audience and writes, including the reason for each proposed marketing suppression. Apply only approved segment and suppression changes and read back results. For any re-engagement send, use [Launch send](launch-send.md) for its own packet and exact approval.

**Reply:** Report counts and provenance for sendable, held, re-engagement and sunset cohorts, the readback or pending approvals, and any unknown engagement data. Cite the principles that changed a choice, only after reading their leaves: `principle-engagement-over-volume`, `principle-consent-is-the-list`, `principle-sends-are-irreversible`.
