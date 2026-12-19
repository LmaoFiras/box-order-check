#!/usr/bin/env bash
# Run on the Docker host, during a maintenance window.
set -euo pipefail
if [[ $# -ne 1 || ! -d "$1" ]]; then
  printf 'Usage: %s /existing/private/backup-directory\n' "$0" >&2
  exit 2
fi
dest=$(cd -- "$1" && pwd -P)
cd "$(dirname "${BASH_SOURCE[0]}")/.."
umask 077
archive="$dest/boxline-backup-$(date -u +%Y%m%dT%H%M%SZ).tar.gz"
temp=$(mktemp -- "$dest/.boxline-backup-XXXXXXXX")
restart=0
cleanup() {
  local status=$?
  trap - EXIT
  rm -f -- "$temp"
  if [[ "$restart" == 1 ]]; then
    docker compose start boxline >&2 || status=1
  fi
  exit "$status"
}
trap cleanup EXIT
if [[ -n $(docker compose ps --status running --quiet boxline) ]]; then
  restart=1
  docker compose stop -t 30 boxline >&2
fi
docker compose run --no-deps --rm -T --user 0 --entrypoint sh boxline -ec '
  cd /var/lib/boxline
  test -f team.json
  if test -d files; then exec tar -czf - -- team.json files; fi
  exec tar -czf - -- team.json
' > "$temp"
tar -tzf "$temp" >/dev/null
# Do not overwrite an earlier snapshot.
ln -- "$temp" "$archive"
printf '%s\n' "$archive"
