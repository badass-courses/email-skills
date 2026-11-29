# Sources

Read this to check a citation or refresh the skill against a newer upstream.

## Standards

| Document | Covers | Used in |
| --- | --- | --- |
| RFC 7208 | SPF: syntax, 10-lookup and void limits, qualifiers, size | [SPF](spf.md) |
| RFC 6376 | DKIM: key records, selectors, `t=`, revocation, rotation | [DKIM](dkim.md) |
| RFC 8301 | DKIM crypto update: RSA ≥1024 MUST, ≥2048 SHOULD; no rsa-sha1 | [DKIM](dkim.md) |
| RFC 8463 | Ed25519 for DKIM | [DKIM](dkim.md) |
| RFC 9989 | DMARC (DMARCbis): tree walk, `np`, `t`, `psd`, historic `pct`/`rf`/`ri` | [DMARC](dmarc.md) |
| RFC 9990 | DMARC aggregate reports and `_report._dmarc` authorization | [DMARC](dmarc.md#external-report-addresses) |
| RFC 8461 | MTA-STS | [BIMI, MTA-STS, TLS-RPT](bimi-mta-sts-tls-rpt.md) |
| RFC 8460 | SMTP TLS reporting | [BIMI, MTA-STS, TLS-RPT](bimi-mta-sts-tls-rpt.md) |
| draft-brand-indicators-for-message-identification-14 | BIMI | [BIMI, MTA-STS, TLS-RPT](bimi-mta-sts-tls-rpt.md) |
| RFC 1034 § 3.6.2, RFC 1035 § 3.3 | CNAME exclusivity; 255-byte character-strings | [Separation](separation.md), [SPF](spf.md) |
| RFC 7505 | Null MX | finding `mx-absent` |

## Receiver policy

- Google, "Email sender guidelines", https://support.google.com/mail/answer/81126, and its FAQ, https://support.google.com/mail/answer/14229414. Checked 2026-11-29: senders of 5,000 or more messages a day need SPF, DKIM and DMARC (`p=none` allowed), with the From domain aligned to SPF or DKIM; spam rate under 0.3%, under 0.1% recommended.

## Upstream skills and tools (read only, never run)

| Repo | Commit read | Date read | What we took |
| --- | --- | --- | --- |
| `ScaleDockHQ/scaledock-skills` (skills `dmarc`, `spf`, `dkim`, `mta-sts`, `tls`, `bimi`) | `3129ad495db5ca79841178c447218333d8700d48` (2026-11-20) | 2026-11-29 | RFC 9989 tag table, tree-walk steps, historic-tag mapping, the rollout ladder with `t=y`, SPF limit and pitfall tables, DKIM key and rotation rules, MTA-STS and TLS-RPT normative sentences. Their `tls` skill covers TLS 1.3 itself, not TLS-RPT; TLS-RPT came from their `mta-sts` requirements and RFC 8460. |
| `domainaware/checkdmarc` | `733997542be5865dc95fcbc5362790433c771d08` (2026-10-13) | 2026-11-29 | What a mature checker flags: duplicate records, `pct`/`rf`/`ri` "removed in RFC 9989", missing `rua`, `p=none` and `sp=none`, unknown tags, SPF string over 255 bytes, record over 450/512 bytes, void and lookup limits, include and redirect loops, unverified external report destinations. |
| `postalsys/mailauth` | `2d9747c5df4570643dda0390e769c7af41282282` (2026-11-17) | 2026-11-29 | Behavior to match: SPF defaults of 10 lookups and 2 void lookups; the DKIM key fetch rejects RSA under 1024 bits by default (`minBitLength`), treats an empty `p=` as revoked, honors `s=` and `h=`, and is lenient about `v=DKIM1` placement outside strict mode. |

## Refreshing

When an upstream moves, re-read the files above at the new commit, update this table, and re-run `npm test`. When an RFC is updated, check every section number cited in the references.
