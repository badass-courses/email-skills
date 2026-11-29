# Skill conventions

## Router, principles and tool cards

- `skills/email-mode/SKILL.md` is the only model-invocable skill. Its description carries discovery triggers. Its body indexes every principle by when it applies and every playbook by the decision it owns.
- Each `principle-*` skill is a short rule that starts with “Apply when…”. Set `disable-model-invocation: true`. Add a principle only if it changes a decision, and link it from the router and at least one playbook.
- Tool cards also set `disable-model-invocation: true`. List input shapes, outputs, exit codes, references and the playbooks that use the tools. Keep procedures in playbooks. Preserve tool directory and reference paths.
- Every skill's frontmatter `name` matches its directory; every skill has a `description`. Read bundled leaves by file path.

## Playbooks

Put procedures in `skills/email-mode/playbooks/<name>.md`. Use `**Owner:**` with comma-separated links to unambiguously name tool cards and `**Principles:**` with comma-separated links to principle leaves. Give numbered steps with runnable script paths relative to the pack root. In `**Reply:**`, name the same principle IDs and tell the agent to cite only those it read and used to change a choice.

Read-only work proceeds. Put exact-approval gates before writes to DNS, provider settings, suppressions or sending, including seed sends. Report acceptance separately from placement, and mark missing evidence UNKNOWN. Cite thresholds with a dated receiver or standards source, or label an operational threshold as pack policy or “observed in one deployment” as appropriate. Do not use real customer data, credentials or deployment identifiers in shared examples.

## Scripts and evals

- Use Node 24 ESM, no dependencies. Read a file or stdin, print structured output and document exit codes (0 pass, 1 review, 2 failure). Keep any live lookup behind an explicit flag and export pure functions for offline tests.
- Keep tool fixtures in their existing `evals/fixtures/` directories and test them with `node:test`. Use example domains and documentation IPs. Cover pass, failure, ambiguity and a boundary.
- Only the router needs `evals/triggers.jsonl`: at least eight triggers with their expected `playbook` and eight near misses with their `owner` (`none` is valid). Each line has `prompt`, `expect` (`trigger` or `skip`) and `why`.
- Run `npm run check`. The routing test checks fixture coverage and wiring; it does not grade a live model.
