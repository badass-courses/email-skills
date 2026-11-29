# SPF (RFC 7208)

Read this for any `spf-*` finding, when someone proposes flattening, or when DMARC passes on DKIM but never on SPF.

## What SPF checks

SPF authorizes IPs to use a domain in the envelope MAIL FROM (the `Return-Path`), not the header From (RFC 7208 § 2.4). Receivers evaluate the record at the MAIL FROM domain. With a null MAIL FROM (bounces), they check the HELO name instead (§ 2.4). The record at the root domain matters only if mail goes out with a root MAIL FROM. ESPs usually use their own or a `bounce.` subdomain.

## One record

Exactly one TXT record per name may start with `v=spf1`; two make every evaluation a permerror (§ 3.2, § 4.5). SPF type 99 records are ignored (§ 3.1). A name that sends no mail should publish `v=spf1 -all` so it cannot be borrowed (§ 10.1.2).

## The 10-lookup limit

At most 10 of `include`, `a`, `mx`, `ptr`, `exists` and `redirect` across the **whole** evaluation, counting every nested include (§ 4.6.4). `ip4`, `ip6`, `all` and `exp` do not count. Over 10 is a permerror, which DMARC treats as an SPF fail. The script walks the full tree. A pass for one IP does not prove the tree is under the limit, because evaluation stops at the first match.

- Each `mx` costs one lookup, and the MX hosts it returns count under a separate limit of 10 address lookups per MX.
- A provider can grow its include at any time. 9 or 10 is a warning for that reason.
- If an include was not captured, the count is a lower bound (`spf-lookups-unknown`). Capture it or run live.

Fix order: remove senders that no longer send, move third parties onto their own MAIL FROM subdomain (each gets its own record), consolidate inside your own zone with `redirect`, and only then flatten. Flattening means replacing includes with literal `ip4`/`ip6`. It saves lookups but freezes the provider's IPs. Only do it with a job that re-resolves and republishes (§ 5.2, § 10.1.1). The record size limit below still applies.

## Void lookups

More than 2 terms whose query returns NXDOMAIN or an empty answer SHOULD give permerror (§ 4.6.4). `postalsys/mailauth` and `checkdmarc` both enforce 2 by default. The usual cause is stale `include:` or `a:` terms pointing at retired names.

## Qualifiers: `~all` vs `-all`

- `-all` (fail): some receivers reject on SPF fail before DMARC runs. That drops forwarded mail which would have passed on an aligned DKIM signature, and that mail never shows up in aggregate reports (RFC 9989 § 7.1).
- `~all` (softfail): the receiver notes the failure and lets DMARC decide. With DMARC at enforcement and DKIM aligned, `~all` is the safer default.
- `?all` (neutral) gives no signal. `+all` authorizes everyone and is always wrong. No `all` and no `redirect` means `?all` (§ 4.7).
- `redirect=` is ignored when `all` is present (§ 6.1).

## Other pitfalls

- `ptr` is slow and unreliable and SHOULD NOT be used (§ 5.5).
- `include:` of a name with no SPF record is a permerror (§ 5.2).
- Keep the name plus all TXT at it under about 450 bytes so the answer fits in UDP (§ 3.4). Each quoted string holds at most 255 bytes (RFC 1035 § 3.3), and strings join with no space, so put the space inside a string (§ 3.3).
- `ip4:192.0.2` without a prefix length is a syntax error. Write `ip4:192.0.2.0/24` (§ 5.6).

## Return-path alignment

DMARC passes on SPF only when the MAIL FROM domain aligns with the header From. Relaxed alignment (the default) needs the same Organizational Domain; `aspf=s` needs an exact match (RFC 9989 § 3.2.10, § 4.4). An ESP's shared bounce domain (`bounces.esp.example.net`) passes SPF but never aligns, so DMARC rests on DKIM alone. The fix is a custom return-path under your domain, usually `bounce.<from domain>` CNAMEd to the ESP. That gives two independent ways to pass.

Gmail requires SPF and DKIM from senders of 5,000 or more messages a day, and the From domain must align with at least one of them (Google, "Email sender guidelines", support.google.com/mail/answer/81126, checked 2026-11-29). Google also recommends aligning both.

To confirm alignment on a real message, read `Authentication-Results` for `spf=pass smtp.mailfrom=<domain>` and compare that domain with `header.from`.
