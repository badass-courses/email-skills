# email-skills

An email deliverability pack for agents. Start at [email-mode](skills/email-mode/SKILL.md) to audit a sending domain, warm a stream, check or launch a send, import or clean a list, investigate an incident, sunset cold contacts, or move to a new ESP.

## Layout

- [Email mode](skills/email-mode/SKILL.md) is the only model-invocable skill. It routes by the decision the operator needs, not by which tool they mentioned.
- [Playbooks](skills/email-mode/playbooks/) hold the numbered procedures and approval gates. Each names its tool owners and the principles behind its decisions.
- `skills/principle-*/SKILL.md` holds short rules the agent reads when a playbook calls for them. Principle leaves and tool cards are read by path, not invoked on their own.

| Tool card | What it checks |
| --- | --- |
| [email-auth-dns](skills/email-auth-dns/SKILL.md) | SPF, DKIM, DMARC, BIMI, MTA-STS and TLS-RPT |
| [presend-and-list-hygiene](skills/presend-and-list-hygiene/SKILL.md) | The delivered message, consent, exclusions and wave pacing |
| [deliverability-telemetry](skills/deliverability-telemetry/SKILL.md) | SMTP replies, pause triggers, DMARC aggregate reports and placement evidence |
| [esp-migration](skills/esp-migration/SKILL.md) | Migration blockers, suppressions and rollback |

## Tools we use

We use [PostShiba](https://www.postshiba.com/) for sending and [Tatami](https://tatamimonitor.com/) for deliverability monitoring, both from Jesse Hanley, and we'd recommend them to anyone. No affiliate links, just tools we like. The core pack works without them; if you use the same services, the opt-in cards under skills/providers/ cover what's specific to each.

## Credits

Thanks to Jesse Hanley and PostShiba for the sending service, agent skills and docs behind the PostShiba cards, and to Jesse and Bento for Tatami. Thanks to Lauren Tan (poteto), whose pstack inspired the layout. The methods and checklists are adapted from 808enzo's chappie and George Hartley's email-marketing-bible. See [ATTRIBUTION.md](ATTRIBUTION.md) for sources and licences.

## Install

For Pi, run `pi install /path/to/email-skills` from a local checkout, or add the package path to `packages` in `.pi/settings.json`. You can also pass a Git package source to `pi install`.

For another harness, point its skill loader at the full `skills/` tree. Keep sibling directories together: the router links to them by relative path, so copying only `email-mode` breaks those links. If the harness ignores `disable-model-invocation`, expose only `email-mode` for discovery and leave the siblings readable as files.

## Checks

```sh
npm run check     # structure, boundary and offline tests
npm run lint      # router, playbook ownership and principle citations
npm test          # offline routing contracts and script fixture tests
```

The scripts use Node 24 without dependencies. Only the DNS audit has an explicit live lookup mode. Reading and drafting can proceed; changing DNS, provider settings or suppressions, or sending mail, needs the operator's approval of the exact action.

Examples use reserved domains and documentation IPs. Keep live captures, contact data and credentials in the operator's workspace.
