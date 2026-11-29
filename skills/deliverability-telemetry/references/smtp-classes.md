# SMTP reply classes

`scripts/classify-reply.mjs` maps one reply line to a class. Basic codes per RFC 5321 section 4.2; enhanced codes per RFC 3463 (`class.subject.detail`) and RFC 7372 (auth codes 5.7.20 to 5.7.27).

## Hardness

- **4xx: soft.** The sending MTA retries. A deferral that exhausts retries becomes a bounce later.
- **5xx: hard** for this attempt. Hard isn't the same as "suppress the address": only a hard `bad_recipient` justifies that on first sight. A 5xx block says something about you, not the person.

## Classes

| Class | Typical codes | Typical text | Usually means | Action owner |
| --- | --- | --- | --- | --- |
| `bad_recipient` | 5.1.1, 5.1.10, 5.2.1 | user unknown, does not exist, disabled | the address is dead | suppress (with approval) |
| `mailbox_full` | 4.2.2, 5.2.2 | over quota, out of storage | the person's problem, often temporary | retry; suppress after repeats |
| `auth_failure` | 5.7.20-5.7.27, 5.7.515 | DMARC policy, unauthenticated | your SPF, DKIM or alignment broke | `email-auth-dns` |
| `block_reputation` | 4.7.28, 5.7.1, 4.7.0 with a tag | blocklist, reputation, unusual rate of unsolicited mail, user complaints | the receiver dislikes your traffic | operator: slow or pause |
| `policy_content` | 5.7.1, 5.7.9, 5.6.x | spam content, policy reasons, URL blocked | this message or its links | content and links review |
| `rate_limit_greylist` | 4.7.0, 4.7.1, 4.2.1, 421 | greylisted, try again later, too many connections | pace, not verdict | let retries run; watch for growth |
| `network_transient` | 4.4.x, 4.3.x, 5.4.7 | timed out, connection refused, TLS failed | transport | check your MTA or theirs |
| `unknown` | anything else | | read it by hand | |

## Rules of thumb

- **Text beats code.** 5.7.1 alone carries blocklist blocks, content blocks and relay refusals. When the classifier matched on code only it says `confidence: "code"`: read the text before acting.
- **Greylisting is benign once.** A greylist reply that keeps coming back for the same receiver after retries is a rate limit or a block wearing a greylist label.
- **A 4.7.x deferral with "reputation" or "unsolicited" in it is a block in slow motion.** It escalates the deferral-spike trigger to "needs the operator".
- **Normalize before counting.** The classifier strips addresses, IPv4 and IPv6, URLs (keeps host), long ids and long numbers, then lowercases. Two replies with the same `signature` are the same reason.
- **Provider tags help.** Some receivers put a short tag in the reply (a bracketed code, a status label). Keep it in the signature; it's often the most stable part of the line.
