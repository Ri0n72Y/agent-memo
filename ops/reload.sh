#!/usr/bin/env bash
# Explicit build/publish/reload; ordinary checkout operations never touch live assets.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
mode=all
if [[ "${1:-}" == --backend-only || "${1:-}" == --client-only ]]; then
  mode=$1; shift
fi
compose=(docker compose -p agent-memo -f compose.yaml "$@" -f compose.live.yaml)
runtime=$(realpath -m ../memory)
# Refuse to publish to an old checkout-mounted deployment or the wrong directory.
id=$("${compose[@]}" ps -q memory)
test -n "$id"
for pair in host:/app/dist/host admin:/app/dist/admin prompts:/app/prompts; do
  directory=${pair%%:*}; target=${pair#*:}
  mounted=$(docker inspect --format "{{range .Mounts}}{{if eq .Destination \"$target\"}}{{.Source}}{{end}}{{end}}" "$id")
  if [[ "$mounted" != "$runtime/$directory" ]]; then
    echo "Runtime mount mismatch for $target; recreate Memory with the new live overlay." >&2; exit 1
  fi
done
# Immutable dependencies and launcher must match the live image.
# Test commands are not executed in the runtime image. Keep lifecycle and build scripts protected.
fingerprint='
  const fs = require("node:fs");
  const pkg = JSON.parse(fs.readFileSync("package.json","utf8"));
  for (const key of Object.keys(pkg.scripts ?? {})) {
    if (key === "test" || key.startsWith("test:")) delete pkg.scripts[key];
  }
  const digest = data => require("node:crypto").createHash("sha256").update(data).digest("hex");
  console.log(digest(JSON.stringify(pkg)));
  for (const path of ["pnpm-lock.yaml","pnpm-workspace.yaml","src/start.ts"]) console.log(digest(fs.readFileSync(path)));
'
host_hash=$(node -e "$fingerprint")
image_hash=$("${compose[@]}" exec -T memory sh -c 'test "$MEMORY_LIVE" = 1 && cd /app && node -e "$1"' sh "$fingerprint")
if [[ "$host_hash" != "$image_hash" ]]; then
  echo "Dependencies or launcher changed; rebuild the Memory image instead of hot reloading." >&2; exit 1
fi
pnpm typecheck
if [[ "$mode" != --client-only ]]; then
  pnpm build:host
  # Do not publish an incompatible Host generation to a running process.
  if ! node -e 'const fs=require("node:fs");const read=p=>JSON.parse(fs.readFileSync(p,"utf8"));if(read("dist/host/host-build.json").host!==read(process.argv[1]).host)process.exit(1)' "$runtime/host/host-build.json"; then
    echo "Protected Host changed; publish only during a planned Memory restart." >&2; exit 1
  fi
fi
if [[ "$mode" != --backend-only ]]; then pnpm build:admin; fi
source ops/publish.sh
publish_artifacts "$mode"
if [[ "$mode" != --client-only ]]; then
  "${compose[@]}" kill -s SIGHUP memory
  echo "Reload signal sent. Check live.reload.complete or live.unchanged in the service logs."
else
  echo "Client published. Existing browsers detect compatible changes without a signal."
fi
