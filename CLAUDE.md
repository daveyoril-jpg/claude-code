# CLAUDE.md

Guidance for Claude Code and other coding agents working in this repository.

## Security hardening for GitHub Actions

Workflow jobs in this repository that call Claude run with three protections.
Keep them when you add or edit a workflow.

1. **Egress-firewall runner.** The job has `runs-on: ubuntu-24.04-firewall`,
   a GitHub-hosted runner that filters the job's outbound network traffic. Do
   not move a job that calls Claude to another runner.
2. **Network allow list.** `.github/egress-firewall.yaml` lists the hosts
   those jobs may reach, besides any that GitHub's firewall allows by default.
   Keep `mode: enforce`, which is what makes the firewall block the rest. Follow
   that file's header when you add a host.
3. **Auto permission mode.** Every step that runs the Claude Code action
   (`uses: anthropics/claude-code-action`, or a local action with a
   `claude_args` input) passes `--permission-mode auto` in `claude_args`. A tool
   call that needs permission and that the allowed tools do not cover then runs
   only if Claude Code's safety review passes it. Allow only the tools the job
   needs, and keep any `--disallowedTools` list a step has. Use `claude-opus-4-6`
   or a newer model: on an older one Claude Code falls back to its default
   permission mode.

`claude.yml` answers `@claude` mentions. The Claude Code action sets
`--permission-mode acceptEdits` for those, and the `--permission-mode auto` in
the workflow's `claude_args`, which comes after it, replaces it.

`.github/workflows/workflow-hardening.yml` fails when a job that runs the Claude
Code action or mentions `ANTHROPIC_FEDERATION_RULE_ID` breaks protection 1 or 3,
or when the allow list is missing, empty, not `mode: enforce`, or names a host
with `*`. It cannot see a job that calls Claude another way, so check new
workflows by hand too. If a job cannot meet protection 1 or 3, add it with the
reason to the matching exemption table in
`.github/scripts/check_workflow_hardening.py`. A job in `EXEMPT_FROM_AUTO_MODE`
must set no permission mode at all. Do not skip or weaken the check.

Keep each workflow's `permissions:` block minimal, and never print tokens or
environment variables in workflow logs.

## Working method: Superpowers

This repository uses the Superpowers skills (https://github.com/obra/superpowers,
MIT). `.claude/settings.json` enables the `superpowers@claude-plugins-official`
plugin, and `.claude/skills/` holds a copy of its skills (commit `22f0b46`) so
they load even where the plugin cannot be installed.

- Before any task, check whether a skill applies, invoke it, and say which one
  you are using.
- New work: `brainstorming`, then `writing-plans`, then
  `subagent-driven-development` or `executing-plans`.
- Bugs and test failures: `systematic-debugging` before proposing a fix.
- Code changes: `test-driven-development` (failing test first).
- Before saying work is done: `verification-before-completion`, then
  `requesting-code-review`; at the end of a branch,
  `finishing-a-development-branch`.
- Also use the built-in `/code-review`, `/security-review` and `/simplify`
  before finishing a change.

To update the skills copy, replace `.claude/skills/` with the `skills/` folder
of a newer Superpowers release and update the commit above.
