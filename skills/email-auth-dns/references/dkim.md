# DKIM keys in DNS (RFC 6376, 8301, 8463)

Read this for any `dkim-*` finding, or before proposing a key rotation.

## Where the key lives

The key for `d=example.com; s=sel` is the TXT record at `sel._domainkey.example.com` (RFC 6376 § 3.6.2). ESPs often publish a CNAME there that points into their zone, and the script follows it and reports `via CNAME`. Publish exactly one key record per selector (§ 3.6.2). The strings of a long TXT record join with no whitespace.

## Selectors cannot be listed

DNS has no way to list the names under `_domainkey`. An audit can only check selectors it is told about. Get them from:

- the `s=` tag of the `DKIM-Signature` header on a real message from each stream;
- the ESP's DNS setup page.

A guessed selector that returns NXDOMAIN proves nothing about the domain. `dkim-selector-missing` means only that **this** name holds no key. Checkers that try a list of common selector names inherit the same blind spot.

## Key strength

The script decodes `p=` with `node:crypto` (SubjectPublicKeyInfo, falling back to PKCS#1) and reports the RSA modulus size.

| Key                 | Finding          | Rule                                                                                          |
| ------------------- | ---------------- | --------------------------------------------------------------------------------------------- |
| RSA under 1024 bits | `dkim-key-short` | Verifiers MUST NOT accept signatures from keys under 1024 bits (RFC 8301 § 3.2)               |
| RSA 1024–2047 bits  | `dkim-key-1024`  | Signers MUST use at least 1024 and SHOULD use at least 2048 (RFC 8301 § 3.2)                  |
| RSA 2048+           | `dkim-key-ok`    | Verifiers handle 1024–4096 (RFC 8301 § 3.2). 4096 may not fit a 512-byte UDP answer (RFC 8301 § 3.3.3) |
| Ed25519             | `dkim-ed25519`   | `k=ed25519`, 32-byte key, 44 base64 characters (RFC 8463 § 4.2)                               |

A 1024-bit RSA key decodes to a 162-byte DER structure (about 216 base64 characters). A 2048-bit key is about 294 bytes (about 392 characters), so it needs two or more quoted strings.

`postalsys/mailauth` refuses RSA keys under 1024 bits by default (`minBitLength`) and rejects the signature, which matches RFC 8301.

Ed25519: RFC 8463 § 5 says verifiers MUST implement it, but receivers don't all do so yet. Sign with both an RSA-2048 selector and an Ed25519 selector. A message signed with two algorithms needs two selectors (RFC 8463 § 6).

## Flags and tags that change the verdict

- `t=y`: the domain is testing. Verifiers MUST treat its messages like unsigned mail, even when the signature fails (RFC 6376 § 3.6.1). Remove it once signing works.
- `p=` empty: the key is revoked, and every signature with that selector fails (RFC 6376 § 3.6.1, § 6.1.2). That is right for a retired selector and wrong if anything still signs with it.
- `v=` must be exactly `DKIM1` and come first, or the record is discarded (RFC 6376 § 3.6.1). `mailauth` is lenient about `v=DKIM1` placement unless run in strict mode.
- `h=` must allow `sha256`. rsa-sha1 MUST NOT be used (RFC 8301 § 3.1).
- `s=` must list `email` or `*` (RFC 6376 § 3.6.1).

## Safe rotation

1. Publish the new key on a **new** selector, next to the old one. Never reuse a selector for a new key (RFC 6376 § 3.1).
2. Switch signing to the new key.
3. Keep the old key published through a transition period that covers mail in transit and late verification (RFC 6376 § 5.2).
4. Remove the old record or revoke it with `p=`.

The operator approves each DNS step and the signing switch. Avoid rotating during a large send. A broken key there fails DKIM for the whole campaign, and with DMARC at enforcement that is mail lost.

## Alignment

DKIM counts for DMARC only when a signature validates and its `d=` aligns with the header From (RFC 9989 § 4.4.1). The ESP's own signature (`d=esp.example.net`) validates but does not align. You need a signature with `d=` under your domain, which is what the ESP's CNAMEd selector provides. Confirm on a real message: `dkim=pass header.d=<your domain>`.
