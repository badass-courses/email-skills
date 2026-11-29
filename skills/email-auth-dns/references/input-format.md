# Input format for `audit-dns.mjs`

Read this when building a capture by hand, converting `dig` output, or a finding says `dns-unknown`.

```json
{
  "domain": "example.com",
  "selectors": ["s1"],
  "returnPath": "bounce.example.com",
  "streams": [
    { "kind": "transactional", "from": "auth.example.com", "returnPath": "bounce.auth.example.com", "selectors": ["tx1"] },
    { "kind": "bulk", "from": "news.example.com", "returnPath": "bounce.news.example.com", "selectors": ["b1"], "trackingHost": "links.news.example.com" }
  ],
  "records": {
    "example.com": { "TXT": ["v=spf1 -all"], "MX": ["10 mx1.example.com."] },
    "_dmarc.example.com": { "TXT": ["v=DMARC1; p=reject; rua=mailto:dmarc-reports@example.com"] },
    "b1._domainkey.news.example.com": { "CNAME": "b1.dkim.esp.example.net." },
    "b1.dkim.esp.example.net": { "TXT": [["v=DKIM1; k=rsa; p=MIIBIjAN", "...rest of the key..."]] },
    "_dmarc.news.example.com": null,
    "_smtp._tls.example.com": {}
  },
  "policies": { "example.com": "version: STSv1\nmode: enforce\nmx: mx1.example.com\nmax_age: 604800\n" }
}
```

## Fields

- `domain` (required): the organizational sending domain. DMARC, BIMI, MTA-STS, TLS-RPT, MX and site verification are checked here.
- `streams` (optional): one entry per mail stream. `from` is the header From domain. `returnPath` is the envelope MAIL FROM domain; it defaults to `from`. `selectors` are DKIM selectors at `from`. `kind` is `transactional` or `bulk` and enables the separation checks. `trackingHost` is the click-tracking hostname.
- Without `streams`, the top-level `selectors`, `returnPath` and `trackingHost` describe one stream sending as `domain`.
- `policies`: MTA-STS policy file bodies keyed by domain. Live mode fetches the file itself.

## What a missing answer means

The script never guesses an answer. Absence is read like this:

| In `records`                                | Read as                                                 |
| ------------------------------------------- | ------------------------------------------------------- |
| name not present                            | not captured (`unknown`): reported, never a pass        |
| `null`                                      | NXDOMAIN                                                |
| `{}`                                        | the name exists with no records (NODATA for every type) |
| `"TXT": []`                                 | NODATA for TXT                                          |
| other types present, this type left out     | not captured, except CNAME (it cannot sit beside data)  |
| `"CNAME"` present                           | followed for TXT, MX and A, up to 8 hops                |

Each TXT answer is a string, or an array of character-strings that is joined without spaces, as receivers do (RFC 7208 § 3.3, RFC 6376 § 3.6.2). Keep the split form when you have it: the script checks the 255-byte limit per string.

## Converting `dig`

`dig +short TXT _dmarc.example.com` prints each record on a line, with its strings quoted. Put every line in the `TXT` array, as an array of the quoted strings. `NXDOMAIN` in the full `dig` status becomes `null`. `NOERROR` with an empty answer becomes `{}` or `"TXT": []`.

Capture these names for a full audit: the domain (TXT, MX), `_dmarc.<domain>` and `_dmarc` for each stream domain and return-path, every SPF include and redirect target (recursively), `<selector>._domainkey.<from>` for each selector, `default._bimi.<domain>`, `_mta-sts.<domain>`, `_smtp._tls.<domain>`, each tracking host (CNAME), and `<domain>._report._dmarc.<host>` for any `rua` that points outside the domain.
