---
name: principle-separate-streams
description: "Keep bulk mail separate from receipts, logins and resets."
disable-model-invocation: true
---

# Separate streams

Apply when designing or changing identities, pools or caller routing. Use separate sending subdomains and provider streams where available. A marketing complaint spike should not delay receipts or resets. Read the actual caller binding; a dashboard label is not proof of separation.
