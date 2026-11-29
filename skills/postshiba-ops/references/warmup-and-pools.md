# Warm-up and IP pools

Source for everything here unless marked: PostShiba guide *Set up IP pools and warm up dedicated IPs*, read 2026-11-29 ([sources.md](sources.md)). Mailbox-provider thresholds quoted from that guide are PostShiba's guidance, not the receivers' own published rules.

## Shared or dedicated

Every cluster starts on shared IPs, which PostShiba keeps warm with steady traffic from many senders.

| Setup | Fits | Watch out for |
| --- | --- | --- |
| Shared IPs | Under about 50,000 messages a month, or bursty volume. Most senders | Nothing to set up; domain reputation still counts |
| Stream pool | One stream (newsletters) must never affect another (resets) | Transactional and marketing always go on separate clusters and pools |
| Tier pool | A platform with several steady, well-behaved customers sharing a reputation | One bad customer hurts the tier; move them out fast |
| Customer pool | One customer with high volume, its own reputation, or a fixed IP to allowlist | Each IP needs that customer's steady daily volume |

- Stay shared until volume is steady. A dedicated IP that sends a few hundred one week and nothing the next looks like a spammer.
- Put two IPs in any pool you depend on.
- Don't spread volume thin; add IPs as volume grows.
- Keep risky mail (a new customer, a list unmailed for months) on shared IPs or its own pool.
- A cluster holds one dedicated IP of its own; more need a pool.

## How pools work

- A pool is a named set of your dedicated IPs. Mail opts in per message with `X-Capsule-Pool`. Mail without the header uses the cluster's own IPs.
- A pool is transactional or bulk, fixed, and attaches only to shared clusters of the same type.
- IP weights run 1 to 100 and are relative.
- An unknown, unattached or empty pool is refused (`502 inject_failed` on REST, `550` on SMTP). It never falls back to shared IPs.
- Dedicated IPs need a payment method on the team (`403 payment_required`). A cancelled IP rests 30 days before resale (`422 cooling_down`).

Traffic split across IPs didn't track the configured weights. *Observed in one deployment.* Read events or analytics by `sending_ip` before you trust a weight.

## What PostShiba does during warm-up

- Limits each new IP for 14 days (Standard), starting at about 100 messages a day per mailbox provider and reaching 10,000 on day 14. Slow is 28 days, Fast is 7. Manual sets no limit and needs an approved account. Set it with `warmup_mode` on `POST /api/v1/teams/:team_id/network/warmup`.
- A day counts only when the IP delivered mail and no provider deferred more than 20%, bounced more than 2% or reported spam above 0.1%. `warmup_hold` on the IP names the signal that held it. `warmup_ends_at` moves out on bad or idle days.
- With overflow on, mail over the limit goes out on the cluster's shared IPs, so pooled mail can leave from a shared IP for the first 14 days. That is expected.
- Slows delivery to a provider that pushes back, and keeps retrying.
- Suppresses permanent bounces, spam reports and unsubscribes automatically.

## The ramp ladder you control

Keep the current sender or the shared IPs as the main path. Send a growing share through the pool, decided once per message and recorded so a retry never goes out twice. Raise each mailbox provider's share on its own.

| Days | Per provider per day through the pool | What to send |
| --- | --- | --- |
| 1 to 2 | 50 to 100 | Most engaged: receipts, replies, recent sign-ins |
| 3 to 4 | About 200 | The same |
| 5 to 7 | About 400 | Add recipients active in the last 60 days |
| 8 to 10 | 600 to 800 | Add the last 90 days |
| 11 to 14 | 1,000 to 1,500 | Grow 30 to 50% a day, no longer doubling |
| 15 to 17 | 2,000 to 3,000 | Regular mix |
| 18 to 21 | 4,000 to 5,000 | Regular mix |
| 22 to 25 | 7,500 to 10,000 | Grow 20 to 30% a day |
| 26 to 30 | Full volume | Everything for the stream |

Move to the next row only when the watch below looks healthy. Most senders reach full volume in 3 to 6 weeks.

## Watch each provider daily

PostShiba doesn't track opens or clicks. Divide each count by `processed`, per mailbox provider, from `GET /api/v1/teams/:team_id/analytics` (use `dimension=sending_ip` for one IP).

| Signal | Healthy | If it rises |
| --- | --- | --- |
| Bounces | Under 2% | Hold the ramp; check list sources; import missed suppressions |
| Spam reports | Under 0.1% (the guide notes Gmail and Yahoo act at 0.3%) | Cut that provider's share 25 to 30%; find and pause the stream |
| Deferrals | About the same as yesterday | Cut that provider's share 25 to 30% until it settles |

A bounce that names a blocklist means stop raising volume and contact PostShiba support. A deferral or bounce spike on a still-warming dedicated IP means slow the whole send, not just that IP. *Observed in one deployment.*

Blocklist checks, Postmaster readings and alert thresholds are the deliverability-telemetry skill's job.

## Adding and retiring IPs

- Add an IP to a warm pool at a low weight, then raise it in steps (the guide suggests 10, 25, 50, 100) after day 14. `add_ip` on an IP already in the pool only changes its weight.
- `remove_ip` retires it from the pool; queued mail pinned to it uses the rest. You still pay for it until you cancel it in **Network**.
- Removing the last IP of an attached pool is `422 last_ip`; detach first.
- An IP that stops sending loses its reputation over a few weeks. Shrink the pool when a stream shrinks.
