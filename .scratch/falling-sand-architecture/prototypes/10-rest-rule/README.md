# PROTOTYPE: Rest rule for fluid Cells (ticket "Bring Isolated Fluid Cells to Rest")

Throwaway. This branch is never merged. The decision lives in ADR-0003 ("Amendment (ticket 10): Rest") on `main`.

## Files

- `10-rest-rule.prototype.html`: the ticket 09 prototype plus the rest rule. Open it in a browser. **Water: keeps flow direction** defaults to 1, and the new slider **Water: rest after N reversals** runs from 0 (today's rule) to 3.
- `sim.js`: the prototype's simulation module, extracted verbatim for Node, plus the rest rule (`w.restN`, 0 = off) and a per-Sub-step write counter (`w.writes`).
- `bench.js`: headless scenarios. `node bench.js <hex 0|1> <N 0..3> <basin|hole|pour> [H] [maxTicks]`, with `SEED=<n>` for the pour scenario.
- `basinw.js`: baseline leveling time at other basin widths, to compare with ADR-0003's figures.
- `results/`: raw output. `results.jsonl` is the first run (1024 × 256, compared Tick by Tick only); `results2.jsonl` and `basin512.jsonl` are 1024 × 512 at depth 48; `seeds.jsonl` is the pour scenario over seeds 2–7.

## The rule as measured

- A surface fluid Cell (no own Element above; mirrored for gases) that is blocked by a solid or by its own Element while pointing into it reverses and counts. At the N-th reversal, state bits 0–1 become `01` (at rest) and it makes no lateral moves.
- Any vertical move, or own Element seen above, wakes it and zeroes the counter (bits 2–3).
- An interior Cell blocked by its own Element forgets its direction (`00`) instead of reversing.
- Surface and interior can only be told apart from the block row where the back neighbor is visible; from the other row, the Cell does nothing.

## Results (4 Sub-steps, seed 1 unless noted)

| Criterion | N=0 (today) | N=1 | N=2 | N=3 |
|---|---|---|---|---|
| Level within 2, 1024 wide at depth 48 (sq / hex) | 38 380 / 38 960 Ticks | stalls (spread 137 / 200) | +1.0 % / +0.4 % | +1.0 % / +0.4 % |
| Final spread | 0–1 | 43–200 | 0–1 | 0–1 |
| Writes per Sub-step in a still lake, over 60 Ticks | ~214 000 | 0 | 0 | 0 |
| Floor hole drained | 100 % | 2–3 % | 100 % | 100 % |
| Final hex drift, centered pour, seeds 1–7 | −9.3 to +1.6 (never settles) | −36 | +1.4 to +7.3 (mean +4.3) | +1.3 to +5.8 (mean +3.6) |
| Square drift | −0.44 | −0.33 | −0.2 to −1.2 | −0.17 |
| Conservation | holds | holds | holds | holds |

Chosen: **N = 3**. The hex residual bias (frozen partial top row, always positive) was accepted with a limit of 10 Cells.

## Discrepancy found

The ticket 09 figures (1230 / 2550 / 5180 Ticks for basins 256 / 512 / 1024 wide at depth 48, level within 2) do not reproduce with this code: `basinw.js` gives about 8 100 / 17 700 / 38 400. It is still linear in width, but about 7× slower. This is followed up in the ticket "Reconcile Water Leveling Speed".
