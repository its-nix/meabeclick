#!/usr/bin/env bash
# Restore a backup of the site's database into an isolated directory, and
# check it.
#
# DOES NOT TOUCH PRODUCTION. It writes only into the target directory you
# name, never into ./data. Promoting a verified restore into production is a
# separate, deliberate act — see server/README.md — because overwriting the
# live database is exactly the mistake this exercise exists to prevent.
#
# The backup is <dir>/meabeclick-<stamp>.db, where <dir> is BACKUP_DIR when
# set, else data/backups (where scripts/backend/backup-db.mjs writes), and
# <stamp> is YYYY-MM-DD-HHmm, the newest when omitted. It lands at
# <target>/meabeclick.db, default target ./restore-drill.
#
# The target is resolved to a canonical path (symlinks included) and refused
# — nothing written — when it is empty, /, $HOME, the repo root, ./data or
# $DATA_DIR, an ancestor of any of those, or anything inside ./data or
# $DATA_DIR. The backup directory is refused the same way, and so is every
# path inside the repo except ./restore-drill. The copy is checked in a
# scratch directory beside the target first, so a corrupt backup cannot
# replace a good drill.
#
# A backup nobody has restored is a hope, not a backup. Run this after any
# change to what gets backed up, and before any cutover.
#
#   bash server/restore-db.sh                          # newest -> ./restore-drill
#   bash server/restore-db.sh 2026-12-20-0300 /tmp/r   # one backup, elsewhere
#   bash server/restore-db.sh '' /tmp/r                # newest, elsewhere
set -euo pipefail
cd "$(dirname "$0")/.."

SRC="${BACKUP_DIR:-data/backups}"
STAMP="${1:-}"
# An explicit empty target is a refusal, not a request for the default.
if [ "$#" -ge 2 ]; then
  TARGET="$2"
else
  TARGET="$PWD/restore-drill"
fi
TARGET_INPUT="$TARGET"

if [ -z "$STAMP" ]; then
  newest="$(ls -1 "$SRC"/meabeclick-*.db 2>/dev/null | sort | tail -1 || true)"
  [ -n "$newest" ] || { echo "no backups in $SRC" >&2; exit 1; }
  STAMP="$(basename "$newest" .db)"; STAMP="${STAMP#meabeclick-}"
fi
[[ "$STAMP" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}$ ]] || { echo "a stamp looks like 2026-12-20-0300" >&2; exit 1; }
DB="$SRC/meabeclick-$STAMP.db"
[ -s "$DB" ] || { echo "no backup for $STAMP at $DB" >&2; exit 1; }

refuse() {
  echo "refusing restore target '$TARGET': $*" >&2
  exit 1
}

# GNU realpath has -m; macOS does not. Python's realpath has the same
# missing-component behavior and keeps the safety checks portable.
realpath_m() {
  if realpath -m -- "$1" 2>/dev/null; then
    return 0
  fi
  python3 - "$1" <<'PY'
import os
import sys
print(os.path.realpath(sys.argv[1]))
PY
}

# sqlite3 exits 0 when this pragma runs. A broken index comes back as text,
# not a failed command; only the exact word "ok" is a pass.
check_db() {
  local db="$1" integrity fk
  if ! integrity="$(sqlite3 -readonly "$db" "PRAGMA integrity_check;" 2>&1)"; then
    echo "integrity check failed for $DB" >&2
    printf '%s\n' "$integrity" >&2
    exit 1
  fi
  [ "$integrity" = "ok" ] || { echo "integrity check failed for $DB: expected ok" >&2; printf '%s\n' "$integrity" >&2; exit 1; }
  fk="$(sqlite3 -readonly "$db" "PRAGMA foreign_key_check;")" || { echo "foreign key check failed for $DB" >&2; exit 1; }
  [ -z "$fk" ] || { echo "FOREIGN KEY VIOLATIONS IN BACKUP" >&2; exit 1; }
}

[ -n "$TARGET" ] || refuse "a restore target must not be empty"
[ ! -L "$TARGET_INPUT" ] || refuse "the restore target must not be a symlink"

# -m so a target that does not exist yet still canonicalises. Symlink
# components are resolved, so a link to ./data is judged as ./data.
CANON="$(realpath_m "$TARGET")" || refuse "could not resolve the path"
[ -n "$CANON" ] || refuse "could not resolve the path"
TARGET="$CANON"

REPO="$(pwd -P)"
REPO_DATA="$(realpath_m "$REPO/data")"
HOME_CANON=""
if [ -n "${HOME:-}" ]; then
  HOME_CANON="$(realpath_m "$HOME")"
fi

# $1 protected path, $2 label, $3 "inside" to also refuse descendants.
guard() {
  local prot="$1" label="$2" descendants="${3:-}"
  [ -n "$prot" ] || return 0
  if [ "$TARGET" = "$prot" ]; then
    refuse "it is $label ($prot)"
  fi
  # TARGET is a strict ancestor of prot.
  if [ "${prot#"$TARGET"/}" != "$prot" ]; then
    refuse "it is an ancestor of $label ($prot)"
  fi
  if [ "$descendants" = "inside" ] && [ "${TARGET#"$prot"/}" != "$TARGET" ]; then
    refuse "it is inside $label ($prot)"
  fi
}

guard "/" "the filesystem root"
guard "$HOME_CANON" "HOME"
guard "$REPO" "the repo root"
guard "$REPO_DATA" "the repo data directory" inside
if [ -n "${DATA_DIR:-}" ]; then
  DATA_CANON="$(realpath_m "$DATA_DIR")"
  if [ "$DATA_CANON" != "$REPO_DATA" ]; then
    guard "$DATA_CANON" "DATA_DIR" inside
  fi
fi

# ./restore-drill is the one path inside the checkout a restore may replace.
DRILL="$REPO/restore-drill"
[ ! -L "$DRILL" ] || refuse "the restore-drill path must not be a symlink"
if [ "$TARGET" != "$DRILL" ] && [ "${TARGET#"$REPO"/}" != "$TARGET" ]; then
  refuse "it is inside the repo ($REPO); only $DRILL may be replaced there"
fi

SRC_CANON="$(realpath_m "$SRC")"
guard "$SRC_CANON" "the backup directory" inside

# Checked in a scratch directory beside the target, then renamed into place.
mkdir -p -- "$TARGET"
scratch="$(mktemp -d "$TARGET/.restore-scratch.XXXXXX")"
trap 'rm -rf "$scratch"' EXIT
cp -- "$DB" "$scratch/meabeclick.db"
check_db "$scratch/meabeclick.db"
rm -f -- "$TARGET/meabeclick.db-wal" "$TARGET/meabeclick.db-shm"
mv -- "$scratch/meabeclick.db" "$TARGET/meabeclick.db"

echo "$TARGET/meabeclick.db"
