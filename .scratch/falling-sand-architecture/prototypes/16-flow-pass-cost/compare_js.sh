#!/bin/bash
# PROTOTYPE (ticket 16): Rust port vs sim14.js, checksum every 10 Ticks, sleeping off and on.
cd "$(dirname "$0")"
while read -r sc W H X T WARM; do
  js=$(node js_check.js $sc $W $H $X $T $WARM | tr -d '\r')
  for sl in 0 1; do
    rs=$(./run.sh --scene $sc --w $W --h $H --hex $X --ticks $((T - WARM)) --warm $WARM --sleep $sl --sum-every 10 --threads 4 \
      | grep '^{"tick"' | sed 's/.*sum":"\([0-9a-f]*\)".*/\1/' | tr -d '\r' | tr '\n' ' ' | sed 's/ $//')
    [ "$js" = "$rs" ] && r=MATCH || r=DIFF
    echo "$r $sc ${W}x$H hex=$X ticks=$T sleep=$sl ($(echo $js | wc -w) checksums, last $(echo $js | awk '{print $NF}'))"
  done
done <<LIST
dam 256 128 0 300 0
dam 256 128 1 300 0
dam 130 70 1 200 0
pour 200 120 0 300 0
pour 200 120 1 300 0
asleep 240 135 0 500 150
asleep 240 135 1 500 150
lake 256 128 0 200 0
lake 256 128 1 200 0
gas 160 96 1 200 0
LIST
