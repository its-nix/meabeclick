#!/usr/bin/env bash
# Puts the lesson agent's parts on the server, from the owner's computer: bash server/lesson-agent/install.sh
# Run again after changing any file here. New runs pick the change up at once.
set -euo pipefail
cd "$(dirname "$0")"
host=${1:-mea}
COPYFILE_DISABLE=1 tar --no-xattrs -c AGENTS.md lesson-guide.md skill worker wall -C ../../static/images/logos logo-slate.svg | ssh "$host" '
  set -euo pipefail
  work=$(mktemp -d); trap "rm -rf $work" EXIT
  tar -x --no-same-owner -C "$work"
  h=/home/lessons
  install -d -o lessons -g lessons -m 700 $h/agent $h/students $h/private $h/worker $h/tmp $h/.codex $h/.config/systemd/user

  # The wall: owned by root, so nothing the agent runs can change it. Before the worker, which checks it.
  install -d -m 755 /etc/codex /etc/codex/hooks
  install -m 755 "$work/wall/bwrap" /usr/local/sbin/bwrap
  install -m 755 "$work/wall/git" /usr/local/sbin/git
  install -m 755 "$work/wall/tool-guard" /etc/codex/hooks/tool-guard
  install -m 644 "$work/wall/tool-guard.mjs" /etc/codex/hooks/tool-guard.mjs
  install -m 644 "$work/wall/requirements.toml" /etc/codex/requirements.toml

  install -o lessons -g lessons -m 644 "$work"/AGENTS.md "$work"/lesson-guide.md $h/agent/
  s=$h/.codex/skills/lesson-visuals
  install -d -o lessons -g lessons -m 700 $h/.codex/skills
  install -d -m 755 "$s"
  install -m 644 "$work"/skill/* "$s/"
  install -m 644 "$work/logo-slate.svg" "$s/logo.svg"
  install -o lessons -g lessons -m 644 "$work/worker/worker.mjs" $h/worker/
  install -o lessons -g lessons -m 644 "$work/worker/lesson-worker.service" $h/.config/systemd/user/
  ln -sfn $h/agent/AGENTS.md $h/.codex/AGENTS.md
  chown -h lessons:lessons $h/.codex/AGENTS.md
  sudo -u lessons XDG_RUNTIME_DIR=/run/user/$(id -u lessons) systemctl --user daemon-reload
  sudo -u lessons XDG_RUNTIME_DIR=/run/user/$(id -u lessons) systemctl --user enable -q lesson-worker
  sudo -u lessons XDG_RUNTIME_DIR=/run/user/$(id -u lessons) systemctl --user restart lesson-worker
'
echo "installed on $host"
