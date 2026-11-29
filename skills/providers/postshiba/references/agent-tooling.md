# Agent tooling: MCP, CLI and the upstream skill pack

Prefer upstream for single API steps. This skill owns the judgment across them: which key, which tool, and what a green result does and doesn't prove. Pins are in [sources.md](sources.md).

## Upstream skills to load for one step

From `postshiba/postshiba-skills` (also shipped in the Cursor plugin; contributions go to `postshiba/sdks`):

| Step | Upstream skill |
| --- | --- |
| Any MCP catalog call; the full tool-to-REST registry | `postshiba` (and its `tools.md`) |
| First application send, end to end | `postshiba-first-send` |
| Create a shared-IP cluster | `postshiba-create-cluster` |
| Issue a one-time SMTP password | `postshiba-create-credentials` |
| Sandbox send | `postshiba-send-test-email` |
| Hosted inbox | `postshiba-create-mailbox` |
| Send from a custom domain | `postshiba-send-from-domain` |
| Import an existing DKIM key | `postshiba-import-dkim` |
| Terminal, script or CI with the `postshiba` command | `postshiba-cli` |

Use them as written. Come back here for readiness, scope choices and anything that spans more than one step.

## The official MCP

- Streamable HTTP at `https://app.postshiba.com/mcp`. The API key goes in `Authorization: Bearer`; a query-string token is rejected. Use `app.postshiba.com`, not the apex. *Docs: Connect MCP.*
- The team comes from the key, so tools take no team id. *Docs: Connect MCP.*
- Every tool maps to a REST endpoint with the same permissions and send gates. *Docs: Connect MCP.*
- **What MCP can't do:** publish DNS, complete KYC or payment, send over SMTP or inject, set `Idempotency-Key` or `X-Capsule-Cluster-Id`, or sandbox with `send_email` (use `send_on_cluster` with `sandbox: true`). *Upstream README.*
- **Secrets stay out of results:** webhook secrets, inbox `webhook_secret`, DKIM private keys and SMTP passwords are redacted. The one exception is `create_smtp_credential`, which returns the new password once. *Docs: Connect MCP.*
- The upstream registry lists 71 tools at the pinned commit. It doesn't list the Support-scope tools `lookup_recipient`, `get_analytics` and `get_status` that Connect MCP names. List the tools the live server actually offers before you rely on one.

### The key-scope boundary

The key is the only fence. MCP has no read-only scope, and an agent acts on whatever it reads, including text in emails and web pages. A prompt injection can call any tool the key allows. *Docs: Connect MCP.*

| Job | Key | Why |
| --- | --- | --- |
| Setup: clusters, domains, credentials, webhooks | Full access, in the operator's shell, deleted when done | Needs writes |
| An app or agent that only sends | Send only | A leak can only send, though as any tenant |
| Watching a send: status, analytics, recipient lookup | Support | Smallest read surface. It still includes `destroy_suppression`, so it isn't read-only |
| Read-only watching with a Full access key | A local proxy that refuses write tools | Upstream has no such scope; one deployment ran a proxy for this. *Observed in one deployment.* |

Never hand a Full access key to an agent that reads untrusted mail.

## The CLI

`@postshiba/cli` (`postshiba`). Pinned commit in [sources.md](sources.md).

- Always pass `--json`. Plain mode never prompts; a non-TTY or `CI` set forces it too. *Upstream skill `postshiba-cli`.*
- Credentials come from `POSTSHIBA_API_KEY`, `POSTSHIBA_TEAM_ID` and `POSTSHIBA_CLUSTER_ID`. Never guess the team id. Prefer env over `postshiba login`, which prompts.
- Exit codes: `0` success, `1` API error (stderr `Error: <message>`, plus `(field: …)`), `2` usage error, including a destructive action without `--yes`. A `429 throttled` is the hourly cap: wait for the next hour.
- Destructive actions (`delete`, `suspend`, `release`, `unassign`, `cancel`, `rotate-secret`, `flush-queue`, `remove-ip`, `detach`, `bulk-delete`) need `--yes`. Pass it only for the exact action the operator approved.
- The CLI also exposes things the MCP registry doesn't: `sending-domains move`, `smtp-credentials enable`, `shield-sites`, `ip-pools`, `emails send-bulk` and `outbound-messages`.

### `postshiba doctor --json`

Source: CLI `src/doctor.js` and `src/render.js` at the pinned commit. Output:

```json
{ "ok": false, "checks": [ { "id": "key", "ok": true, "detail": "…", "fix": "…" } ] }
```

| `id` | Passes when | Note |
| --- | --- | --- |
| `key` | `GET /api/v1/users/me` succeeds | `detail` is the key owner's email. Don't echo it |
| `team` | A team id is configured | Not checked against the key |
| `cluster` | Some cluster on the team has `sending_ready` | Any cluster, not the one your caller uses |
| `sending_domain` | Some domain has `dkim_status` and `return_path_status` both `verified` | Any tenant's domain. An imported-key domain with `rp.` pending fails here even though it can send |

`ok` is true only when every check passes. The command exits `0` when `ok`, else `1`.

Doctor proves the key works and the team has *a* ready cluster and *a* verified domain. It doesn't check your tenant, your From domain, credentials, webhooks, suppressions, warm-up or the deployed caller. Read it with `scripts/doctor-read.mjs`, then run `scripts/readiness.mjs` for the rest.
