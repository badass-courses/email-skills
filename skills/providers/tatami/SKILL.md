---
name: tatami
description: Interpret Tatami delivery events, blocklist alerts and reputation signals.
disable-model-invocation: true
---

# Tatami, by Jesse Hanley's Bento

[Tatami website](https://tatamimonitor.com/)

Use only if the operator monitors with Tatami. Start with the [Deliverability incident playbook](../../email-mode/playbooks/deliverability-incident.md). See [dated public sources](references/sources.md).

## What it shows

Tatami is a paid, hosted deliverability monitor. It ingests one event webhook from an ESP or MTA such as PostShiba, SendGrid, Mailgun, AWS SES, Postmark, SparkPost, Resend or KumoMTA. It needs no DNS changes.

- **Delivery:** delivered, deferred and bounced counts by tenant; reports explain bounce codes and can be shared as filtered links.
- **Alerts and reputation:** bounce and blocklist alerts via Slack, Discord or email; signals from Google, Yahoo and Microsoft plus checks of 100+ blocklists.
- **Agent queries:** ask about delivery, domains, IPs or bounces through the linked [MCP server](https://mcp.tatamimonitor.com). Use only the operator's approved account and permissions.

## What it can't prove

- **Inbox placement.** Delivered is a provider event, not proof of which folder got the message. Check a receiving mailbox for folder evidence.
- **Events the ESP never forwarded.** When a stream is missing or quiet, check the sender's own events and the webhook coverage before treating the gap as zero.
- **That its “normal” bands are receiver rules.** Record the tenant or stream, provider, time window, denominator and comparison baseline. Verify any receiver threshold against its own dated source.

Check the exact change with the operator before configuring a webhook or sharing a report. Keep recipient data and account identifiers private.
