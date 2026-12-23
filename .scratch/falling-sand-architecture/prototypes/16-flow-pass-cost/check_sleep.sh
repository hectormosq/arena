#!/bin/bash
# PROTOTYPE (ticket 16): sleeping on vs off at 1920x1080, checksum compared every 10 Ticks. Output: results/check_sleep.jsonl
cd "$(dirname "$0")"; mkdir -p results; : > results/check_sleep.jsonl
for hx in 0 1; do
  ./run.sh --check-sleep --exec spin --threads 8 --scene dam    --hex $hx --ticks 2000          | tail -1 | tee -a results/check_sleep.jsonl
  ./run.sh --check-sleep --exec spin --threads 8 --scene pour   --hex $hx --ticks 2000          | tail -1 | tee -a results/check_sleep.jsonl
  ./run.sh --check-sleep --exec spin --threads 8 --scene lake   --hex $hx --ticks 600 --warm 900 | tail -1 | tee -a results/check_sleep.jsonl
  ./run.sh --check-sleep --exec spin --threads 8 --scene asleep --hex $hx --ticks 2000 --warm 900 | tail -1 | tee -a results/check_sleep.jsonl
done
