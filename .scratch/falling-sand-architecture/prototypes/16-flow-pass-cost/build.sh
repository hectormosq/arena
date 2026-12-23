#!/bin/bash
# PROTOTYPE (ticket 16): build the benchmark in the rust:1-slim container (Docker Desktop, WSL2).
export MSYS_NO_PATHCONV=1
D=$(cd "$(dirname "$0")" && pwd -W 2>/dev/null || pwd)
docker volume create flowbench-cargo >/dev/null; docker volume create flowbench-target >/dev/null
docker run --rm -v "$D":/work -v flowbench-cargo:/usr/local/cargo/registry -v flowbench-target:/target \
  -e CARGO_TARGET_DIR=/target -w /work rust:1-slim cargo build --release
