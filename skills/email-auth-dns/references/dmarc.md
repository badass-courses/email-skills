# DMARC (RFC 9989, DMARCbis)

Read this for any `dmarc-*` finding, or when planning a move toward `p=reject`. RFC 9989 obsoletes RFC 7489. Aggregate reports are RFC 9990 and failure reports RFC 9991. Section numbers are RFC 9989 unless noted.

## What RFC 9989 changed

- **The tree walk replaces the Public Suffix List.** To find the policy and the Organizational Domain, receivers query `_dmarc.<name>` and walk up the labels, at most eight queries. A name with more than eight labels jumps to its last seven (§ 4.10). The `psd=` tag (`y`, `n`, `u`) lets a domain declare itself a public suffix or an organizational boundary (§ 4.7).
- **`pct`, `rf` and `ri` are historic.** RFC 9989 receivers ignore them (§ C.5.2, IANA DMARC Tags registry). `pct=0` becomes `t=y` (test mode: apply one level below `p`). A partial `pct` like `pct=25` no longer softens anything, so the full policy applies (§ A.6). Older RFC 7489 receivers still honor `pct` and ignore `t`.
- **`np=` is new.** It sets the policy for subdomains that do not exist (NXDOMAIN), so made-up names can be rejected while real subdomains stay softer (§ 4.7). `np` defaults to `sp`, then `p`.
- **`t=y` is new** (test mode), replacing the `pct=0` trick (§ 4.7).
- **External report addresses need authorization** through `_report._dmarc` (RFC 9990 § 4). See below.
- A missing or invalid `p` with a valid `rua` is treated as `p=none`. With no valid `rua` either, there is no DMARC processing (§ 4.10.1).

`checkdmarc` warns on `pct`, `rf` and `ri` with "removed in RFC 9989", on a missing `rua`, and on `p=none` and `sp=none`. This script reports the same conditions.

## Record rules

- TXT at `_dmarc.<domain>`. `v=DMARC1` must be the first tag, exact and case-sensitive, or the record is ignored (§ 4.7, § 4.8).
- More than one `v=DMARC1` record at a name: all are discarded (§ 4.10).
- `sp` works only on an Organizational Domain record; on a subdomain record it is ignored (§ 4.7).
- Without `rua`, receivers MUST NOT send aggregate reports (§ 4.7), and nobody can see who is sending as you.

## Which record applies

Policy discovery (§ 4.10.1) uses the record at the Author Domain if there is one (tag `p`). Otherwise it walks up to the Organizational Domain or PSD record, which applies `sp` to existing subdomains and `np` to non-existent ones. The script reports `dmarc-inherited` when a stream's From domain has no record of its own, and computes the effective policy.

## External report addresses

When the `rua` mailbox's domain has a different Organizational Domain from the policy domain, receivers query `<policy domain>._report._dmarc.<mailbox host>`. Without a `v=DMARC1` record there, they ignore the URI (RFC 9990 § 4). The report vendor publishes it, either per domain or as a wildcard `*._report._dmarc.<host>`. A mailbox inside your own domain that forwards to the vendor avoids the extra lookup (§ 11.6).

## The ladder

Move one rung at a time, and stay on each rung until the aggregate reports show no legitimate mail failing (§ 5.1, § 7.4):

1. **Collect.** `v=DMARC1; p=none; rua=mailto:dmarc-reports@example.com`. Reading the reports is the job of `deliverability-telemetry`.
2. **Align.** Every legitimate stream passes SPF or DKIM with an aligned domain. Domains headed for `p=reject` MUST NOT rely on SPF alone; they need aligned DKIM, because forwarding breaks SPF (§ 7.4).
3. **Quarantine.** Optionally start with `p=quarantine; t=y`, then `p=quarantine`.
4. **Reject.** Optionally `p=reject; t=y`, then `p=reject`. Add `np=reject` at any rung; it touches only names that do not exist.

The RFC suggests at least a month at `p=none`, then an equal period at `quarantine`, for domains whose users post to mailing lists (§ 7.4). Mailing lists and forwarders are where `p=reject` breaks legitimate mail (§ 7.4, RFC 7960).

Each policy change is a DNS change and needs the operator's approval of the exact record.

## Receiver requirements (dated)

- Gmail: senders of 5,000 or more messages a day must publish DMARC (`p=none` is enough) and align the From domain with SPF or DKIM (Google, "Email sender guidelines", support.google.com/mail/answer/81126, checked 2026-11-29).
- These are floors. `p=none` complies but does not protect the domain from spoofing.

## Security notes

Relaxed alignment means anyone who controls a subdomain's SPF or DKIM can pass DMARC for the parent. Keep subdomain delegation tight, or use `adkim=s` and `aspf=s` (§ 11.8).
