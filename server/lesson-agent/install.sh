#!/usr/bin/env bash
# Puts the agent's instructions on the server, from the owner's computer.
# Run again after changing any file here. New runs pick the change up at once.
# Student tasks keep the prompt they were made with (student-prompt.txt).
set -euo pipefail
cd "$(dirname "$0")"
host=${1:-mea}
COPYFILE_DISABLE=1 tar --no-xattrs -c AGENTS.md lesson-guide.md setup-prompt.txt student-prompt.txt student-schedule.json trial | ssh "$host" '
  set -e
  rm -rf /home/lessons/agent/trial
  install -d -o lessons -g lessons -m 700 /home/lessons/agent /home/lessons/students /home/lessons/.codex
  tar -x --no-same-owner -C /home/lessons/agent
  chown -R lessons:lessons /home/lessons/agent
  ln -sfn /home/lessons/agent/AGENTS.md /home/lessons/.codex/AGENTS.md
  chown -h lessons:lessons /home/lessons/.codex/AGENTS.md
'
echo "installed on $host"
