---
name: principle-sends-are-irreversible
description: "Approve the exact send and prove whether it happened before retrying."
disable-model-invocation: true
---

# Sends are irreversible

Apply when testing, scheduling, retrying or moving live mail. Approval covers the exact action, not a similar later one. Keep the approved message, audience and waves tied to the evidence; changes need fresh approval. Resolve uncertain sends before retrying, and roll back future routing rather than replaying accepted mail.
