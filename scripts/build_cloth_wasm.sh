#!/usr/bin/env bash
# Builds rust/cloth-wasm (the MagicaCloth 2 solver) into src/engine/clothWasm.wasm. Needs cargo with the toolchain
# rust/cloth-wasm/rust-toolchain.toml pins (rustup installs it). This Mac's Santa blocks rustup's binaries: CI's
# "Cloth WASM" job builds it and uploads the file as an artifact (gh run download <run> -n clothWasm.wasm).
set -euo pipefail
cd "$(dirname "$0")/../rust/cloth-wasm"
cargo build --locked --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/hasu_cloth.wasm ../../src/engine/clothWasm.wasm
ls -l ../../src/engine/clothWasm.wasm
