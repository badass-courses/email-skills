# Stream separation, tracking domains and Postmaster verification

Read this for `separation-*`, `tracking-*`, `cname-at-apex` or `postmaster-*` findings, or when planning a new sending setup.

## Transactional apart from bulk

Logins, password resets and receipts must arrive even on the day a marketing send draws complaints. Give each stream its own:

- **From subdomain**, for example `auth.example.com` for transactional and `news.example.com` for bulk;
- **DKIM selector** with `d=` at that subdomain;
- **return-path**, for example `bounce.auth.example.com` and `bounce.news.example.com`.

Mailbox providers build reputation per domain as well as per IP. Keeping the streams on separate subdomains stops a bulk complaint spike from dragging transactional mail into spam. The root's DMARC record still covers both through `sp` (see [DMARC](dmarc.md#which-record-applies)). Observed in one deployment: one-time login codes sent from the same root domain as bulk sends were the highest-risk gap in the audit.

The script reports `separation-shared-domain` when declared transactional and bulk streams share a From domain or a return-path. It can't know your streams unless you declare them in the input ([input format](input-format.md)).

## Tracking CNAMEs

Click tracking rewrites links through a hostname such as `links.example.com`, usually CNAMEd to the ESP's redirect service. Many senders share that service, so its reputation (and any blocklisting of it) attaches to the hostname in your links.

- A tracking host directly under the root (`links.example.com`) ties that reputation to the root domain that every stream shares (`tracking-on-root`). Put it under the bulk subdomain (`links.news.example.com`).
- Transactional mail gains nothing from click tracking and carries the risk (`tracking-on-transactional`). Turn tracking off for that stream in the ESP; that change is the operator's.
- Check that the tracking host serves HTTPS. Plain-HTTP redirects in mail look worse to filters and to readers. This script does not test it.

## CNAME at the apex

A CNAME cannot coexist with other records, and the zone apex always has SOA and NS. A CNAME there breaks MX and TXT lookups (RFC 1034 § 3.6.2). DNS hosts offer ALIAS or CNAME flattening for this. Use that, or A/AAAA records.

## Postmaster verification

Google Postmaster Tools shows Gmail's view of a domain: spam rate and compliance status. Gmail's sender guidelines tie mitigation support to a spam rate under 0.3% and recommend staying under 0.1% (Google, "Email sender guidelines", support.google.com/mail/answer/81126, checked 2026-11-29). You can't watch that number without verification.

Verification is a `google-site-verification=` TXT at the domain (or a CNAME Google issues). The script checks for the TXT at the root. If verification used the CNAME method, `postmaster-unverified` is a false alarm, so check before proposing a record. Reading Postmaster data is the job of `deliverability-telemetry`.
