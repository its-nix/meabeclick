# Codex run-folder verification

The installed `codex --version` returned `codex-cli 0.172.0`. The Dockerfile pins
`@openai/codex@0.149.0`, so the probe used that version through npx. A fresh
temporary directory outside the repo contained `AGENTS.md` and
`.agents/skills/probe/SKILL.md`. Each file held a different synthetic sentinel.
The skill had `name: probe` and a description matching the reporting task.
Neither sentinel appeared in the prompt.

Commands as run:

```sh
npx --yes @openai/codex@0.149.0 --version
npx --yes @openai/codex@0.149.0 exec -C /tmp/meabeclick-run-folder-probe.UzbEQS --skip-git-repo-check --ephemeral --ignore-user-config --sandbox read-only 'Report the exact sentinels you were instructed with. Use the probe skill if it is available. Report one sentinel per line.'
```

Version and output excerpt:

```text
codex-cli 0.149.0
OpenAI Codex v0.149.0
…
/bin/zsh -lc "sed -n '1,200p' /tmp/meabeclick-run-folder-probe.UzbEQS/.agents/skills/probe/SKILL.md"
…
AGENTS_PEBBLE_3CA15D
SKILL_CEDAR_71FB8E
```

Codex read `AGENTS.md` automatically and discovered the skill from its
description. It explicitly read the skill body with a shell tool.

The production booking and independent-review invocations disable shell tools.
The same probe with those restrictions returned only the `AGENTS.md` sentinel.

```sh
npx --yes @openai/codex@0.149.0 exec -C /tmp/meabeclick-run-folder-probe.UzbEQS --skip-git-repo-check --ephemeral --ignore-user-config --sandbox read-only --disable shell_tool --disable unified_exec -c 'web_search="disabled"' 'Report the exact sentinels you were instructed with. Use the probe skill if it is available. Report one sentinel per line.'
```

```text
I’m using the available probe skill to report the instructed sentinel exactly.
…
AGENTS_PEBBLE_3CA15D
```

Package 1 puts general classroom guidance and legacy approved math rules in
`AGENTS.md`. Booking generation receives approved generation rules there. Independent
preparation review and the question box receive the general guidance alone.
Task-specific contracts and fenced inputs stay in their prompts.

Restricted runs receive all compiled guidance in `AGENTS.md`, including future
level-specific guidance.

Codex 0.149.0 also loads `AGENTS.md` or `AGENTS.override.md` from the effective
`CODEX_HOME`. The `--ignore-user-config` flag skips the user configuration file.
Before each application subprocess starts, including retries, the runner
checks for those two instruction files. If either exists, it refuses to start
Codex with `engine-home-guidance`. Run-folder guidance is rebuilt for every
visual generation attempt.
