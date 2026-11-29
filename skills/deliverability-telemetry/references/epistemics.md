# Epistemics: what telemetry can and can't tell you

Method adapted from `808enzo/chappie` `skills/deliverability` (pinned in [sources.md](sources.md)).

## Acceptance is not placement

- **Acceptance**: the receiving server answered 250 and took the message. ESP "delivered" events mean this and nothing more.
- **Placement**: where the receiver then put it (inbox, a tab, spam, or silently dropped). No receiver reports the folder to the sender.
- A 99.9% delivered rate says nothing about the inbox. Report the two on separate lines, always.
- A **silent block** shows up as normal acceptance with no response. Only the response index and Postmaster show it; a refusal-driven read reports everything as fine.

## No uncited norms

- Receivers publish complaint lines; those are cited with source and date in [triggers.md](triggers.md).
- Nobody publishes an acceptable bounce rate, delivery rate or inbox rate. Figures that circulate as norms come from one platform's own customer base. Don't quote them, not even to reject one. If the operator brings one, check its numerator, denominator and window.
- When there's no number, give the metric's definition and build a baseline from the sender's own history: the median and spread per provider across recent sends.
- A number from our own production is "observed in one deployment", never a norm.

## Unknown is a result

- A source you can't read is UNKNOWN in the report. Silence from a source isn't a healthy reading.
- Stale counts are UNKNOWN too. Postmaster lags by a day or more and shows no row on low-volume days.
- A provider with no postmaster tool leaves you with refusals and the index. Say that's enough to detect but not always to explain.

## A swap doesn't cure behavior

- A new IP, sending domain, Return-Path or ESP changes what the receiver sees. It doesn't change what the receiver has already observed about the list and its engagement.
- Moving during a placement failure adds a fresh warm-up to an unsolved problem, and the new identity inherits the same audience.
- Reputation moves through sending behavior over time: who gets mail, how often, and whether they want it. Fix the audience first.

## Reading discipline

- **One change per reading window.** Otherwise the cause stays unknown even when numbers recover.
- **Read late enough.** Deferrals resolve into acceptances or refusals over the retry window. Read a send's index only after its retry queue has emptied.
- **Group by provider, not by the domain after the @.** A company domain hosted by a large mailbox provider belongs to that provider: read it off MX.
- **Share and count together.** Providers read both.
