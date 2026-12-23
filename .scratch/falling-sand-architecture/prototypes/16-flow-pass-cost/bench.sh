#!/bin/bash
# PROTOTYPE (ticket 16): the reference matrix at 1920x1080, Cell Size 1, 4 Sub-steps. Output: results/*.json
cd "$(dirname "$0")"; mkdir -p results
run() { local name=$1; shift; echo "== $name"; ./run.sh "$@" 2>/dev/null | tail -1 | tee results/$name.json | cut -c1-260; }
for hx in 0 1; do
  for cfg in "spin 8 1" "spin 8 0" "rayon 8 1"; do
    set -- $cfg; ex=$1; th=$2; sl=$3; tag="h${hx}_${ex}${th}_s${sl}"
    run dam_$tag    --scene dam    --hex $hx --exec $ex --threads $th --sleep $sl --ticks 2000
    run pour_$tag   --scene pour   --hex $hx --exec $ex --threads $th --sleep $sl --ticks 2000
    run lake_$tag   --scene lake   --hex $hx --exec $ex --threads $th --sleep $sl --warm 900 --ticks 600
    run asleep_$tag --scene asleep --hex $hx --exec $ex --threads $th --sleep $sl --warm 900 --ticks 2000
  done
done
