#!/bin/zsh
set -euo pipefail

cd /Users/patriciodussel/mission-control

export NODE_ENV=production
export PORT=4000

LOCK_DIR=".next-build.lock"

wait_for_lock() {
  local waited=0
  while [[ -d "$LOCK_DIR" ]]; do
    if (( waited >= 300 )); then
      echo "[start-production] Timed out waiting for build lock"
      exit 1
    fi
    sleep 1
    waited=$((waited + 1))
  done
}

validate_document_chunks() {
  local dist_dir="$1"
  local document_path="$dist_dir/server/pages/_document.js"
  local document_chunks
  local chunk_ref
  local chunk_path

  [[ -f "$document_path" ]] || return 1

  document_chunks="$(sed -n 's/.*X(0, *\[\(.*\)\],.*/\1/p' "$document_path" | head -n 1)"

  if [[ -z "$document_chunks" ]]; then
    local document_chunk_id
    document_chunk_id="$(sed -n 's/.*X(0,\[\([0-9][0-9]*\)\].*/\1/p' "$document_path" | head -n 1)"
    if [[ -n "$document_chunk_id" ]]; then
      [[ -f "$dist_dir/server/chunks/$document_chunk_id.js" ]] || return 1
    fi
    return 0
  fi

  for chunk_ref in ${(s:,:)document_chunks}; do
    chunk_ref="${chunk_ref//[[:space:]\"]/}"
    chunk_ref="${chunk_ref//\'}"
    [[ -n "$chunk_ref" ]] || continue

    if [[ "$chunk_ref" == <-> ]]; then
      chunk_path="$dist_dir/server/chunks/$chunk_ref.js"
    else
      chunk_path="$dist_dir/server/$chunk_ref.js"
    fi

    [[ -f "$chunk_path" ]] || return 1
  done
}

has_valid_build() {
  [[ -f ".next/BUILD_ID" ]] || return 1
  [[ -f ".next/server/webpack-runtime.js" ]] || return 1
  [[ -f ".next/server/pages/_document.js" ]] || return 1

  if ! validate_document_chunks ".next"; then
    return 1
  fi

  return 0
}

mkdir -p logs
wait_for_lock

if [[ -d ".next.building" && ! -d "$LOCK_DIR" ]]; then
  mv ".next.building" ".next.building.abandoned-$(date +%Y%m%d-%H%M%S)"
fi

if ! has_valid_build; then
  echo "[start-production] Missing or inconsistent production build. Rebuilding before start."
  /bin/zsh /Users/patriciodussel/mission-control/scripts/build-production.sh
fi

exec /Users/patriciodussel/mission-control/node_modules/.bin/next start -p "$PORT"
