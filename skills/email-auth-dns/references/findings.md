# Finding codes

Read this when a finding code needs explaining or you are deciding what to fix first. Severity drives the exit code: any `fail` exits 2, any `warn` exits 1, info only exits 0. Within a severity, the script sorts by the order of this table.

## fail: authentication is broken or a receiver returns permerror

| Code                   | Meaning                                                                    | Reference                          |
| ---------------------- | -------------------------------------------------------------------------- | ---------------------------------- |
| `dmarc-multiple`       | Two `v=DMARC1` records at one name; receivers discard both                 | [DMARC](dmarc.md)                  |
| `dmarc-missing`        | No usable DMARC record at the domain or any parent                         | [DMARC](dmarc.md)                  |
| `dmarc-invalid`        | Bad version, bad `p`/`sp`/`np` value                                       | [DMARC](dmarc.md)                  |
| `spf-multiple`         | Two `v=spf1` records; every check is permerror                             | [SPF](spf.md)                      |
| `spf-syntax`           | Unknown term, bad `ip4`/`ip6`, string over 255 bytes, over 10 MX hosts     | [SPF](spf.md)                      |
| `spf-too-many-lookups` | More than 10 DNS-querying terms across the include tree                    | [SPF](spf.md#the-10-lookup-limit)  |
| `spf-void-lookups`     | More than 2 terms hit NXDOMAIN or empty answers                            | [SPF](spf.md#void-lookups)         |
| `spf-include-missing`  | An `include` or `redirect` target has no SPF record                        | [SPF](spf.md)                      |
| `spf-loop`             | An include chain points back at itself                                     | [SPF](spf.md)                      |
| `spf-pass-all`         | `+all` authorizes every host                                               | [SPF](spf.md)                      |
| `spf-missing` (fail)   | A return-path domain has no SPF; SPF cannot pass                           | [SPF](spf.md)                      |
| `dkim-key-short`       | RSA key under 1024 bits; verifiers MUST NOT accept it                      | [DKIM](dkim.md)                    |
| `dkim-key-invalid`     | Bad `v`, `k` or `s`, or `p=` does not decode                               | [DKIM](dkim.md)                    |
| `dkim-multiple`        | More than one key record at a selector                                     | [DKIM](dkim.md)                    |
| `dkim-sha1-only`       | `h=` forbids sha256                                                        | [DKIM](dkim.md)                    |
| `cname-at-apex`        | CNAME at the zone apex                                                     | [Separation](separation.md)        |
| `bimi-invalid`, `mta-sts-invalid`, `mta-sts-policy-invalid`, `mta-sts-mx-mismatch`, `tls-rpt-invalid` | Record or policy file broken | [BIMI, MTA-STS, TLS-RPT](bimi-mta-sts-tls-rpt.md) |

## warn: works today, exposed or fragile

| Code                        | Meaning                                                                | Reference                                    |
| --------------------------- | ---------------------------------------------------------------------- | -------------------------------------------- |
| `dmarc-p-missing` (warn)    | No `p`, but `rua` is set, so receivers act as `p=none`                 | [DMARC](dmarc.md)                            |
| `spf-unaligned`             | Return-path is outside the From organization (or `aspf=s` mismatch)    | [SPF](spf.md#return-path-alignment)          |
| `dmarc-p-none`              | Effective policy is none: spoofing goes unchecked                      | [DMARC](dmarc.md#the-ladder)                 |
| `dmarc-no-rua`              | No aggregate reports requested                                         | [DMARC](dmarc.md)                            |
| `dmarc-rua-unauthorized`    | External `rua` lacks its `_report._dmarc` record                       | [DMARC](dmarc.md#external-report-addresses)  |
| `dmarc-sp-weaker`           | Subdomains get a weaker policy than the domain                         | [DMARC](dmarc.md)                            |
| `dmarc-obsolete-tag`        | `pct`, `rf` or `ri`, historic under RFC 9989                           | [DMARC](dmarc.md#what-rfc-9989-changed)      |
| `dkim-key-1024`             | RSA 1024–2047 bits; RFC 8301 says SHOULD use 2048                      | [DKIM](dkim.md)                              |
| `dkim-testing`              | `t=y`: verifiers treat the mail as unsigned                            | [DKIM](dkim.md)                              |
| `dkim-selector-missing`     | No key at a selector you named                                         | [DKIM](dkim.md#selectors-cannot-be-listed)   |
| `dkim-revoked`              | `p=` empty; signatures with this selector fail                         | [DKIM](dkim.md)                              |
| `separation-shared-domain`  | Transactional and bulk send as one domain or one return-path           | [Separation](separation.md)                  |
| `tracking-on-root`          | Click-tracking host sits directly under the root domain                | [Separation](separation.md)                  |
| `tracking-on-transactional` | A transactional stream rewrites links                                  | [Separation](separation.md)                  |
| `spf-lookups-unknown`       | Count is a lower bound: includes not captured                          | [Input format](input-format.md)              |
| `spf-lookups-near-limit`    | 9 or 10 lookups used                                                   | [SPF](spf.md)                                |
| `postmaster-unverified`     | No `google-site-verification` TXT at the root                          | [Separation](separation.md#postmaster-verification) |
| `spf-ptr`, `spf-neutral-all`, `spf-no-all`, `spf-size`, `spf-redirect-ignored`, `spf-missing` (non-sending root), `dmarc-psd`, `dmarc-unrelated-txt`, `bimi-dmarc-not-enforced`, `tls-rpt-absent` (with MTA-STS) | See the area reference | |

## info: context, not a defect

`spf-softfail`, `spf-hardfail`, `spf-macro`, `dmarc-inherited`, `dmarc-np`, `dmarc-testing`, `dmarc-sp-ignored`, `dmarc-unknown-tag`, `dmarc-rua-unverified`, `dkim-key-ok`, `dkim-ed25519`, `dkim-selectors-unknown`, `bimi-absent`, `bimi-no-evidence`, `mta-sts-absent`, `mta-sts-testing`, `mta-sts-policy-unchecked`, `tls-rpt-absent`, `mx-absent`, `separation-unknown`, `postmaster-verified`, `dns-unknown`.

`dns-unknown`, `dmarc-rua-unverified`, `mta-sts-policy-unchecked` and `dkim-selectors-unknown` mark gaps in what was checked. Close them before calling a domain clean.
