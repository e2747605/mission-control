#!/bin/zsh
set -euo pipefail

cd /Users/patriciodussel/mission-control

LOCK_DIR=".next-build.lock"
BUILD_DIR=".next.building"
TIMESTAMP="$(date +%Y%m%d-%H%M%S)"

mkdir -p logs

wait_for_lock() {
  local waited=0
  while [[ -d "$LOCK_DIR" ]]; do
    if (( waited >= 300 )); then
      echo "[build-production] Timed out waiting for existing build lock"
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

cleanup_lock() {
  rmdir "$LOCK_DIR" 2>/dev/null || true
}

trap cleanup_lock EXIT

wait_for_lock
mkdir "$LOCK_DIR"

if [[ -d "$BUILD_DIR" ]]; then
  mv "$BUILD_DIR" ".next.building.abandoned-$TIMESTAMP"
fi

if [[ -d ".next/types" ]]; then
  rm -rf ".next/types"
fi

if [[ -d "$BUILD_DIR/types" ]]; then
  rm -rf "$BUILD_DIR/types"
fi

echo "[build-production] Building into $BUILD_DIR"
NEXT_DIST_DIR="$BUILD_DIR" /Users/patriciodussel/mission-control/node_modules/.bin/next build

if [[ ! -f "$BUILD_DIR/BUILD_ID" || ! -f "$BUILD_DIR/server/webpack-runtime.js" || ! -f "$BUILD_DIR/server/pages/_document.js" ]]; then
  echo "[build-production] Build artifacts incomplete in $BUILD_DIR"
  exit 1
fi

if ! validate_document_chunks "$BUILD_DIR"; then
  echo "[build-production] Missing _document runtime dependencies in $BUILD_DIR"
  exit 1
fi

if [[ -d ".next" ]]; then
  mv ".next" ".next.previous-$TIMESTAMP"
fi

mv "$BUILD_DIR" ".next"
echo "[build-production] Production build ready"
