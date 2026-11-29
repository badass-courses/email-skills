# DMARC aggregate reports

`scripts/dmarc-rua.mjs` reads aggregate (RUA) reports and says who sends as your domain and whether enforcement would hurt your own mail.

## Schema

- RFC 7489 appendix C: the original `feedback` schema, usually without an XML namespace.
- RFC 9990 (DMARCbis aggregate reporting): namespace `urn:ietf:params:xml:ns:dmarc-2.0`; adds `np`, `testing`, `discovery_method` and `generator`; drops `pct`. Its policy override types are `local_policy`, `mailing_list`, `other`, `policy_test_mode` and `trusted_forwarder` (`forwarded` and `sampled_out` were removed). Schema detail cross-read from `domainaware/parsedmarc`.
- The policy itself is RFC 9989. Many reporters still send RFC 7489-shaped XML; the script reads both and reports `namespace`.

Each `record` gives `source_ip`, `count`, `policy_evaluated` (disposition and the **aligned** DKIM and SPF results), `identifiers` (`header_from`) and `auth_results` (raw DKIM `d=` and selector, SPF domain, each with its own result). Aligned results decide DMARC; raw results show who authenticated as what.

## Input handling

- gzip and zip are unwrapped offline (zip: stored or deflate, first `.xml` entry).
- Each decompressed report is capped at 16 MB, the ceiling `dmarcguardhq/parse-dmarc` uses against decompression bombs.
- There's no live mode. Fetch reports from the RUA mailbox yourself and pass the files.

## Known senders

`--known known.json`:

```json
{ "ips": ["192.0.2.0/28", "2001:db8::/32"], "dkim_domains": ["example.com"] }
```

A source counts as yours if its IP is in `ips`, it passes DKIM for a domain in `dkim_domains`, or any of its mail passed DMARC (a spoofer can't). Without a known list, only the last test applies.

## Source categories

| Category | Rule |
| --- | --- |
| `aligned` | DMARC pass share ≥ `pass_share_line` (default 95%, starting construction: forwarding breaks SPF on some legitimate mail) |
| `noise` | failing, under `min_source_messages` (default 10) |
| `yours_failing` | failing and identified as yours: enforcement would quarantine or reject your own mail |
| `unidentified_failing` | failing and not identified: a forgotten sender, a forwarder or spoofing |

Each failing source gets a `hint`. "Authenticates as `vendor.example.org` but not as `example.com`" means a vendor signs or bounces with its own domain: configure it to sign DKIM with yours.

## Verdict

| Verdict | Exit | When |
| --- | --- | --- |
| `not_ready` | 2 | any `yours_failing` source, regardless of coverage |
| `unknown` | 1 | fewer than `min_reports` (default 2) reports or under `min_days` (default 14) days of coverage. Both are starting construction: two weeks so weekly senders appear |
| `review` | 1 | `unidentified_failing` sources remain. Identify each before enforcing |
| `ready` | 0 | every source with enough mail is aligned |

`ready` means the reports show no harm from enforcing. Changing the published record is `email-auth-dns`'s job, and it needs the operator's approval.
