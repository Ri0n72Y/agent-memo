#!/usr/bin/env bash
# Full update of an existing AgentMemo live installation, from a private terminal.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
die() { echo "$*" >&2; exit 1; }

[[ -t 1 ]] || die "Run pnpm redeploy directly in a private terminal."
# Keep the lock through the exec so this run uses the newly fetched script.
[[ $(git branch --show-current) == main ]] || die "Switch to main first."
changes=$(git status --porcelain)
[[ -z "$changes" ]] || die "Commit or stash checkout changes first."
if [[ $# == 0 ]]; then
  exec 9>"$(git rev-parse --git-path agent-memo-redeploy.lock)"
  flock -n 9 || die "Another deployment is running."
  legacy=$(docker ps -q --filter label=com.docker.compose.project=amadeus-memory --filter label=com.docker.compose.service=memory)
  [[ -z "$legacy" ]] || die "A legacy Memory service is running."
  current=$(docker compose -p agent-memo -f compose.yaml ps -aq memory)
  [[ -n "$current" && "$current" != *$'\n'* ]] || die "Expected one installed memory container."
  runtime=$(realpath -m ../memory)
  for pair in host:/app/dist/host admin:/app/dist/admin prompts:/app/prompts; do
    target=${pair#*:}
    mount=$(docker inspect -f "{{range .Mounts}}{{if eq .Destination \"$target\"}}{{.Source}}:{{.RW}}{{end}}{{end}}" "$current")
    [[ "$mount" == "$runtime/${pair%%:*}:false" ]] || die "Check live mount $target before updating. See LIVE-RUNTIME.md."
  done
  git fetch origin main
  git merge-base --is-ancestor HEAD FETCH_HEAD || die "Local main cannot fast-forward to origin/main."
  git merge --ff-only FETCH_HEAD
  exec bash ops/redeploy.sh "$(git rev-parse FETCH_HEAD)"
fi
[[ $# == 1 && $1 == "$(git rev-parse HEAD)" && -e /proc/self/fd/9 ]] || die "Usage: pnpm redeploy"
echo "Deploying $(git rev-parse --short HEAD)"

# Reuse the existing live configuration. Never enable LAN by guessing from .env.
compose=(docker compose -p agent-memo -f compose.yaml)
id=$("${compose[@]}" ps -aq memory)
[[ -n "$id" && "$id" != *$'\n'* ]] || die "Expected one existing memory container."
files=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project.config_files"}}' "$id")
case "$files" in
  "$PWD/compose.yaml,$PWD/compose.lan.yaml,$PWD/compose.live.yaml"|\
  "$PWD/compose.yaml,$PWD/compose.live.yaml,$PWD/compose.lan.yaml") compose+=(-f compose.lan.yaml) ;;
  "$PWD/compose.yaml,$PWD/compose.live.yaml") ;;
  *) die "Unexpected Compose project files. Check LIVE-RUNTIME.md." ;;
esac
compose+=(-f compose.live.yaml)
"${compose[@]}" config --quiet
db=$("${compose[@]}" ps -q surreal)
[[ -n "$db" && $(docker inspect -f '{{.State.Health.Status}}' "$db") == healthy ]] || die "SurrealDB is not healthy."

# Finish both builds before interrupting service.
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build:admin
pnpm build:host
"${compose[@]}" build memory
"${compose[@]}" stop memory
bash ops/publish.sh
"${compose[@]}" up -d --no-build --no-deps --force-recreate --wait memory

# A container may have restarted. Only read authorization lines from this start.
id=$("${compose[@]}" ps -q memory)
started=$(docker inspect -f '{{.State.StartedAt}}' "$id")
urls=$(docker logs --since "$started" "$id" 2>/dev/null |
  sed -nE 's|^Dashboard authorization: (https?://[^/[:space:]]+/\?token=[a-f0-9]{64})$|\1|p')
[[ -n "$urls" ]] || die "No current Dashboard authorization URL found."
printf '\nDashboard authorization (private)\n%s\n' "$urls"
