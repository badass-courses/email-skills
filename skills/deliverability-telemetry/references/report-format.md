# Report format

One report per read. Plain text, in this order, so the operator can scan it on a phone.

```text
Sources: <source> <ok|date|none -> UNKNOWN> | ...
Acceptance: <provider> <accepted %>, deferrals <last-hour %> | ...
Placement: PRI <provider> <index> (median <m>) | Postmaster spam <rate>, <verdict> | seeds <result or none>
New:
  [<verdict>] <one line per new class or fired trigger, from check-triggers "report">
  [unknown] <one line per blind spot>
Cross-check: <the example line checked, against which second source, and what it showed>
Verdict: <benign | watching | needs the operator>. <one sentence: why, and the action you recommend with "needs your OK" if it changes anything>
```

Rules:

- **One line per new class**, not per message. Give the count and the normalized reason.
- **Acceptance and placement get separate lines.** Never merge them into "deliverability is fine".
- **Every UNKNOWN is listed.** If the only sources are blind, the verdict is "watching", the status is UNKNOWN, and the recommended action is to get the missing source.
- **The cross-check is real.** Name the second source and what it showed. If you couldn't check, say "not cross-checked" and why.
- **No norms.** Compare to the provider's own history or a cited line; see [epistemics.md](epistemics.md).
- **Verdict levels:**
  - **benign**: nothing new above a known reason, nothing blind.
  - **watching**: something new or drifting that doesn't yet justify a change, or a blind spot.
  - **needs the operator**: a cited line crossed, a new block or auth failure, or a known sender failing DMARC. Name the action (pause a wave to one provider, fix a record) and wait for approval.

## Example: a quiet day with one blind spot

```text
Sources: esp_events ok (3 providers, 24h) | postmaster:gmail 2026-11-28 | dmarc_rua none -> UNKNOWN | seeds none
Acceptance: gmail.com 99.5%, deferrals 1.0%/h | outlook.com 99.4%, 1.0%/h | yahoo.com 99.6%, 1.2%/h
Placement: PRI gmail 1.01 (median 1.00) | outlook 0.97 (0.95) | yahoo 1.01 (1.00) | Postmaster spam 0.04%, USER_FEEDBACK_POSITIVE
New:
  [unknown] dmarc_rua: no aggregate reports collected; alignment of other senders is unread
Cross-check: not needed; nothing new fired.
Verdict: watching. Landing at all three providers; add a rua= mailbox so DMARC is readable (email-auth-dns).
```
