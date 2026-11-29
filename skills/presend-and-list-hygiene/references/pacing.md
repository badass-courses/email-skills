# Pacing: waves, ramp, burst and silence

`wave-plan.mjs` turns a segment summary into waves, most engaged first, with a hold point between each.

## Input

```json
{
  "segment": "weekly-note",
  "signal": "clicks",
  "suppressionSource": "esp-suppression-api",
  "buckets": { "new_0_30d": 400, "engaged_30d": 2600, "engaged_31_60d": 1500, "engaged_61_90d": 900,
               "engaged_91_180d": 1200, "engaged_over_180d": 3100, "unconfirmed": 150 },
  "exclusions": { "buyers": 320, "refunds": 12, "suppressions": 540, "unsubscribes": 210 },
  "history": { "lastSendVolume": 5000, "daysSinceLastSend": 7 },
  "options": { "engagementWindowDays": 90, "holdHours": 2, "silenceDays": 14, "rampMultiple": 2, "maxWaveSize": 20000 }
}
```

Bucket counts are already net of exclusions. `options` is optional; the values shown are the defaults, except `maxWaveSize`, which defaults to no cap. Bucket meanings are in [audience-and-hygiene.md](audience-and-hygiene.md).

## How waves are built

1. Tiers go out in order: new signups and 30-day clickers, then 31 to 60 days, then 61 to 90. Each wave holds one tier group, so the engaged cohort's results arrive before anyone colder is mailed.
2. **Ramp cap.** Wave 1 may be at most `rampMultiple` × `lastSendVolume`. Each later wave may be at most `rampMultiple` × the wave before it. A tier bigger than the cap splits across waves. The rule follows email-marketing-bible's "never more than double between sends" (EMB policy). Google also asks senders to ramp changed traffic separately ("Email sender guidelines", read 2026-11-29).
3. **Burst and silence.** When `daysSinceLastSend` ≥ `silenceDays`, wave 1 is capped at `lastSendVolume` itself, with no growth, and the plan warns `cadence-reset`. A list that went quiet has lost the engagement signal that recent sends would have given, so a sudden spike looks like a new sender. The pattern seen in one deployment: about twenty sends in twenty days, twenty days of silence, then a launch to the whole list, which landed in spam. The 14-day default is pack policy. Tune it to the list's normal cadence.
4. No `history`: the plan warns `history-unknown` and leaves waves uncapped. Get the last send's volume before signing off.
5. **Hold points.** Between waves, wait `holdHours` (default 2, pack policy: long enough for deferrals and first complaints to show). Then read the wave's results against the pause triggers.

## Pause triggers

The thresholds live in deliverability-telemetry's references ([`deliverability-telemetry/references/triggers.md`](../../deliverability-telemetry/references/triggers.md)). Read them there; this skill doesn't restate them. At each hold point:

- A trigger hit: stop. Don't start the next wave. Cut what's left of the send to the most recent clickers, or hold it, and hand diagnosis to deliverability-telemetry.
- Data that isn't in yet (Postmaster lags by a day or more): the hold point stands on the signals you can read now (bounces, deferrals and complaints from webhooks). Note the gap in the packet.

The pause has to work: confirm before wave 1 that the ESP can stop a scheduled or in-flight send, and who presses the button.

## Cadence after a launch

After a burst, step back to the normal cadence. Don't go silent. Daily close emails to the whole list compound complaints. Send them to recent clickers, and give everyone else at most one.
