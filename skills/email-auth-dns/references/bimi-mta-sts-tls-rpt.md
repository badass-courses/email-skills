# BIMI, MTA-STS and TLS-RPT

Read this for `bimi-*`, `mta-sts-*` or `tls-rpt-*` findings. All three are optional. BIMI concerns mail you send. MTA-STS and TLS-RPT protect mail sent **to** the domain. The script checks presence and syntax only. It does not fetch the BIMI SVG or certificate, and it does not test the MTA-STS host's TLS.

## BIMI (draft-brand-indicators-for-message-identification-14)

- TXT at `default._bimi.<domain>` (other selectors via the `BIMI-Selector` header). It starts with `v=BIMI1`.
- `l=` is an `https` URL to an SVG Tiny PS logo. `a=` is an `https` URL to the evidence document (a VMC or CMC mark certificate) (draft § 4.3).
- Receivers show the logo only when the message passes DMARC under an enforcing policy (`quarantine` or `reject`), so `p=none` or `t=y` makes BIMI inert (`bimi-dmarc-not-enforced`).
- Several large mailbox providers display the logo only when `a=` holds a mark certificate (`bimi-no-evidence`).
- One record per selector.

## MTA-STS (RFC 8461)

- TXT at `_mta-sts.<domain>`: `v=STSv1; id=<1–32 letters or digits>`. Exactly one record, or senders assume no policy (§ 3.1). A CNAME to the TXT is allowed (§ 3.1).
- The policy file is served at `https://mta-sts.<domain>/.well-known/mta-sts.txt` with a valid certificate. Senders do not follow redirects (§ 3.3).

  ```text
  version: STSv1
  mode: enforce
  mx: mx1.example.com
  mx: *.mail.example.net
  max_age: 604800
  ```

- `mode` is `enforce`, `testing` or `none`. `max_age` is in seconds, up to 31557600. Each MX gets its own `mx:` line, and `*.` matches exactly one left-most label (§ 3.2, § 4.1).
- Under `enforce`, an MX that matches no `mx:` line gets no mail from MTA-STS senders (`mta-sts-mx-mismatch`).
- Change order: update the policy file first, then the TXT `id` (§ 8.1).
- Start in `testing` with TLS-RPT on, and move to `enforce` when the reports are clean.

Live mode fetches the policy file (no redirects, 10-second timeout). Offline, put the file body under `policies` in the input, or the script reports `mta-sts-policy-unchecked`.

## TLS-RPT (RFC 8460)

- TXT at `_smtp._tls.<domain>`: `v=TLSRPTv1; rua=mailto:tls-reports@example.com`. `rua` takes `mailto:` or `https:` URIs, comma-separated (§ 3).
- Exactly one record (§ 3).
- With MTA-STS published and no TLS-RPT, delivery failures caused by the policy go unseen (`tls-rpt-absent` at warn).
