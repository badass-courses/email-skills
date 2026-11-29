# New sending domain

**Owner:** [email-auth-dns](../../email-auth-dns/SKILL.md), [deliverability-telemetry](../../deliverability-telemetry/SKILL.md)

**Principles:** [principle-authenticate-before-sending](../../principle-authenticate-before-sending/SKILL.md), [principle-separate-streams](../../principle-separate-streams/SKILL.md), [principle-measure-at-the-inbox](../../principle-measure-at-the-inbox/SKILL.md)

1. Name the From domain, known DKIM selectors and envelope return-path for each stream. Read the selector from the ESP setup or a delivered message, not from a list of guesses. Check [stream separation](../../email-auth-dns/references/separation.md).
2. Run `node skills/email-auth-dns/scripts/audit-dns.mjs input.json` with a [DNS capture](../../email-auth-dns/references/input-format.md), or `node skills/email-auth-dns/scripts/audit-dns.mjs --live example.com --selector s1 --return-path bounce.example.com` for public DNS. Resolve uncaptured answers and unknown selectors before calling the domain clean. Read the [ranked findings](../../email-auth-dns/references/findings.md) and the reference for each failure.
3. Identify the deployed account, sender identity, send path, credential scope and expected event route. Use your provider's card if one exists. A healthy account does not prove the deployed caller or domain.
4. Draft the smallest fix first: broken records, aggregate reporting, alignment per stream, key strength, then policy and optional BIMI, MTA-STS or TLS-RPT. For DMARC enforcement, run `node skills/deliverability-telemetry/scripts/dmarc-rua.mjs --known known.json report.xml`; resolve unknown or failing legitimate sources and follow the [DMARC ladder](../../email-auth-dns/references/dmarc.md#the-ladder) one rung at a time.
5. Before editing DNS, show the exact record name, type, value and reason. For provider setup, name the exact change, scope and target. Reuse a known live credential; unknown inventory is not empty. Apply only approved changes, then read back DNS and provider state.
6. Use a delivered message from the deployed caller to verify Authentication-Results and folder; get separate approval if a seed send is needed. Verify that a live event for the intended sender reached the right consumer. A sample event is not live proof. Report provider, caller, recipient, event route and post-check separately.

**Reply:** Lead with the verdict. Give finding codes, DNS evidence, exact proposed changes and any coverage gaps. For a provider check, give each readiness line and its evidence. Cite the principles that changed a choice, only after reading their leaves: `principle-authenticate-before-sending`, `principle-separate-streams`, `principle-measure-at-the-inbox`.
