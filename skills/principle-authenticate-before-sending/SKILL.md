---
name: principle-authenticate-before-sending
description: "Prove alignment on delivered mail before enforcing policy."
disable-model-invocation: true
---

# Authenticate before sending

Apply when setting up a sender or tightening DMARC. DNS proves what is published; the receiving mailbox’s Authentication-Results proves what the delivered message used. Move DMARC up one rung only after aggregate reports account for legitimate senders. Do not rely on SPF alone for reject ([RFC 9989 § 7.4](https://www.rfc-editor.org/rfc/rfc9989.html#section-7.4)).
