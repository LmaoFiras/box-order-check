#!/usr/bin/env bash
# Restore only to a NEW, empty Compose project. Never replace active data.
set -euo pipefail
if [[ $# -ne 2 || ! -f "$2" || ! "$1" =~ ^[a-z0-9][a-z0-9_-]+$ ]]; then
  printf 'Usage: %s new-compose-project /path/to/trusted-boxline-backup.tar.gz\n' "$0" >&2
  exit 2
fi
if [[ "$1" == "boxline" ]]; then
  echo 'Choose a separate restore project, not the normal Boxline project.' >&2
  exit 2
fi
archive=$(realpath -- "$2")
cd "$(dirname "${BASH_SOURCE[0]}")/.."
# Validate path/types without extracting. Only regular files and directories
# in the known backup structure are permitted. Refuse existing populated volumes.
python3 - "$archive" <<'PY'
import sys, tarfile
with tarfile.open(sys.argv[1], 'r:gz') as a:
    seen = set()
    for m in a:
        path = m.name.rstrip('/')
        if path in seen or '\\' in path or any(x in ('', '.', '..') for x in path.split('/')):
            raise SystemExit('Unsafe or duplicate backup member: ' + repr(path))
        if not (m.isfile() or m.isdir()) or not (path in ('team.json', 'files') or path.startswith('files/')):
            raise SystemExit('Unexpected backup member: ' + repr(path))
        if path == 'team.json' and not m.isfile():
            raise SystemExit('team.json is not a regular file')
        if path == 'files' and not m.isdir():
            raise SystemExit('files is not a directory')
        seen.add(path)
    if 'team.json' not in seen:
        raise SystemExit('Incomplete backup; team.json is required')
PY
docker compose -p "$1" run --no-deps --rm -T --user 0 --entrypoint sh boxline -ec '
  target=/var/lib/boxline
  test -z "$(ls -A "$target")" || { echo "Target volume is not empty" >&2; exit 1; }
  umask 077
  tar -xzf - --no-same-owner --no-same-permissions -C "$target"
  chown -R node:node "$target"
  chmod 700 "$target"
  chmod 600 "$target/team.json"
' < "$archive"
printf 'Backup restored to test project %s. Nothing was promoted to production.\n' "$1"
