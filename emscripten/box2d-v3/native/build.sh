#!/usr/bin/env bash
# Rebuild the standalone Box2D reactor with the Emscripten 3.1.17 SDK.
set -euo pipefail

compiler_version=$(emcc --version)
if [[ "$compiler_version" != *" 3.1.17 "* ]]; then
    echo "Activate Emscripten 3.1.17 before building the Box2D v3 WASM module" >&2
    exit 1
fi

bridge_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
source_dir=$(cd "$bridge_dir/../../../sources/box2d-v3" && pwd)
build_dir=$(mktemp -d)
trap 'rm -rf "$build_dir"' EXIT

emcc -std=c17 -O3 -ffp-contract=off -D_POSIX_C_SOURCE=200809L -D_DEFAULT_SOURCE \
    -DBOX2D_DISABLE_SIMD -DNDEBUG -I "$source_dir/include" \
    "$source_dir"/src/*.c "$bridge_dir/bridge.c" --no-entry \
    -s STANDALONE_WASM=1 -s ALLOW_MEMORY_GROWTH=1 \
    -o "$build_dir/box2d-v3.wasm"

install -m 0644 "$build_dir/box2d-v3.wasm" "$bridge_dir/../box2d-v3.wasm"
install -m 0644 "$source_dir/LICENSE" "$bridge_dir/../LICENSE.box2d"
