#!/bin/bash
# PROTOTYPE (ticket 16): run the benchmark binary in the rust:1-slim container. ./run.sh <flowbench args>
export MSYS_NO_PATHCONV=1
D=$(cd "$(dirname "$0")" && pwd -W 2>/dev/null || pwd)
docker run --rm -v "$D":/work -v flowbench-cargo:/usr/local/cargo/registry -v flowbench-target:/target \
  -e CARGO_TARGET_DIR=/target -w /work rust:1-slim /target/release/flowbench "$@"
