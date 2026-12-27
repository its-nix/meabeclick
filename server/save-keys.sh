#!/usr/bin/env bash
# Copies the two files a rebuild needs and git does not hold (.env and
# service-account.json) from the server to this computer. Run it on the
# owner's computer, once now and again after any change to either file.
#
#   bash server/save-keys.sh                       # mea -> ~/.meabeclick-recovery
#   bash server/save-keys.sh <ssh host> <folder>
#
# The files are secrets: the folder is 0700, the files 0600, nothing is printed,
# and a folder inside a git checkout is refused.
set -euo pipefail
umask 077

HOST="${1:-mea}"
DEST="${2:-$HOME/.meabeclick-recovery}"
REMOTE_DIR="${REMOTE_DIR:-/home/meabeclick/mea-beclick}"

parent="$DEST"
while [ ! -d "$parent" ]; do parent="$(dirname "$parent")"; done
if git -C "$parent" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "refusing: $DEST is inside a git checkout" >&2
  exit 1
fi

mkdir -p "$DEST"
chmod 700 "$DEST"
tmp="$(mktemp -d "$DEST/.new.XXXXXX")"
trap 'rm -rf "$tmp"' EXIT

# Both files are read and checked before either saved copy is replaced.
for f in .env service-account.json; do
  ssh "$HOST" "cat '$REMOTE_DIR/$f'" > "$tmp/$f"
  [ -s "$tmp/$f" ] || { echo "$f came back empty; the saved copy is unchanged" >&2; exit 1; }
done
for f in .env service-account.json; do mv -f "$tmp/$f" "$DEST/$f"; done
echo "saved .env and service-account.json to $DEST"
