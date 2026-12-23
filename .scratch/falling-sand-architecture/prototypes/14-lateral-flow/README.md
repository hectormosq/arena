# PROTOTYPE: Faster lateral fluid flow (ticket "Prototype Faster Lateral Fluid Flow")

Throwaway. This branch is never merged. Whatever is decided goes into ADR-0003 on `main`.

## Files

- `14-lateral-flow.prototype.html`: the ticket 10 page with the candidate rule. Open it in a browser. **Lateral rule** switches between *Fast flow* and *Today*, **Reach k** sets the Cells per Sub-step, and **World** offers the 1920 × 1080 reference (slow in JS). Scenarios: *Dam break (target shape)*, *Hole in a lake floor*, *Determinism*, plus the ticket 09/10 ones.
- `sim.js`: the simulation module (ticket 10 code plus `lateralPass`). `w.lat = { mode: 'glide', k, leap, platoon, aim, wake, look, steer }` turns the pass on; `null` is today's rule. `reverseOrder` reruns the pass bottom-up from a snapshot, to check that row order does not matter.
- `level.js`: dam break of the left eighth, lake ending at 1/10 of the height. `node level.js <W> <H> <hex> glide <k> [maxTicks]`, with `PLT=64 AIM=1 LEAP=1 RN=15 LOOK=8192 STEER=1` for the final rule (`REV=1` for the order check, `SUM=1` prints the checksum).
- `bench.js`: the ticket 10 bench; `LAT=1` adds the final rule. Used for the pour scenario over seeds 1–7.
- `hole2.js`: lake on a shelf, hole opened at x = 200; prints the water left above the shelf after 3 000 Ticks.
- `cost.js`: time of the lateral pass against the Margolus Sub-step on a mid-flow dam break.
- `peek.js`, `ascii.js`: column heights and an ASCII view of state bits (`o` no direction, `<` `>` direction, `R` Rest).
- `results/`: raw output of the final rule. `small`, `q`, `half`, `ref` = 256 × 128, 480 × 270, 960 × 540, 1920 × 1080; `pour_h<hex>_s<seed>`.

## Why today's rule is slow

Leveling is limited by **flux**, not by how fast one Cell moves. In a dam break only the surface of each terrace can move sideways (interior Cells are blocked by their own Element), so about one Cell per Sub-step crosses any column, in single file. Time is then proportional to the mass to move, W · d. Making single Cells faster does not change this:

| Variant (256 × 128, 4 Sub-steps) | Square level ≤ 2 | Hex | Why it stalls or stays slow |
|---|---|---|---|
| Today | ~2 540 | ~2 600 | single file |
| Glide k = 4 … 64 (slide up to k along support, stop at the first edge) | 650–700 for every k | stalls at spread 3–5 | flux still single file; fast Cells use up their 3 reversals and come to Rest on terraces |
| Micro-passes (k pair swaps per Sub-step) | stalls at 5 | stalls at 9 | same Rest problem, and k full-grid passes |
| Leap (cross air when leaving a face) | 290 (k = 32) | stalls | the dam drips into one falling curtain next to its face |
| + aim, Rest after 15 reversals, platoon, drop wake within 64 | 160 | 280 | fast, but skates over holes and strands a film beyond 64 Cells |
| + leap stops after passing over support, wake over the whole Empty run | 340 | 450 | drains fully; ~7.5× today at every size (time still ∝ W · d) |
| **+ steer (final)** | **60** | **120** | whole rows move, so flux grows with the lake |

## The final rule

After each Margolus Sub-step, a row-local pass (rows read the row below as it was before the pass; checked bit-identical when run bottom-up from a snapshot). Only liquids with `flow` take part. A Cell is **supported** if no Cell below it (both below it on hex) holds a lighter fluid.

1. **Steer.** For each run of flowing liquid in the row: if the Empty run beside it holds an unsupported Cell (a step down) on exactly one side, every supported Cell of the run turns toward that side, and its counter clears.
2. **Aim.** A supported Cell with no direction yet and Empty beside it faces that side (hash on a tie).
3. **Drop wake.** A supported resting Cell whose neighbouring Empty run holds a step down faces it (hash on a tie) and clears its counter. A level lake has no step down, so it stays at Rest.
4. **Glide / leap.** A supported Cell with a direction moves up to k = 32 Cells through Empty along its direction. A run that starts over air (leaving a face) may keep crossing air; once it has passed over support it stops on the next unsupported Cell, from which it falls. It never moves through a non-Empty Cell.
5. **Platoon.** A Cell directly behind a moving Cell with the same direction moves by the same amount, up to 64 Cells behind the head.
6. **Facing heads** across one gap split the gap; an odd middle Cell goes to the side `pcg4d(x, y, substep, seed ^ salt)` picks.
7. Write-back is a permutation (movers to targets, displaced Empty Cells to the vacated origins in order), so mass is conserved by construction.

Rest needs 15 reversals (counter in `state` bits 2–5, which were free) instead of 3. With 3, fast Cells came to Rest on terraces and leveling stalled at spread 10–13.

## Results (final rule, 4 Sub-steps, seed 1, Rest after 15)

| Size | Today (≈ 3.1 · W · d / 4) | Square level ≤ 2 | Hex level ≤ 2 |
|---|---|---|---|
| 256 × 128 | 2 540 | 60 | 120 |
| 480 × 270 | 10 040 | 130 | 400 |
| 960 × 540 | 40 180 | 440 | 1 340 |
| **1920 × 1080 (target ≤ 3 600)** | **160 700** | **1 930 (32 s)** | **not reached by the 4 000 cap: spread 8 at 3 860; ≈ 5 000 (~83 s) extrapolated** |

At every size except hex 1920 × 1080 (stopped while still moving): final spread 0–1, conservation holds, 0 writes per Sub-step in the still lake, same checksum when the pass runs in reverse row order.

- **Hole in a lake floor** (256 × 128, hole 4 wide): 0 of 2 560 Cells left above the shelf on both Lattices (today's rule also drains fully). Without the full-run wake, 7 % stayed stranded.
- **Centered pour** (1024 × 256, seeds 1–7): the World stops changing before Tick 1 200 and stays level within 1 Cell. Final offset: square −0.63 to +0.89 Cells; hex −0.79 to −4.63 (mean −2.4), inside ticket 10's 10-Cell bound, now leaning left instead of right.
- **Fall**: unchanged, one Cell per Sub-step, so a fall across the 1080-row screen still takes ~4.5 s.
- **Cost** (960 × 540, mid-flow, unoptimized JS): the pass takes 2.7× (square) and 6.7× (hex) the time of the Margolus Sub-step. Structurally it is one more row-parallel pass per Sub-step (read the row and the row below, write the row) plus segmented scans, so on the GPU it adds roughly one grid read and write per Sub-step; the JS figure overstates it, but the CPU backend at 2M Cells is the risk.
- **Hex support from one Cell below** (`hexAny`, tried to speed up the hex dam collapse): faster at first, slower overall (960 × 540: 2 020 Ticks against 1 340). Not adopted; raw output in `results/hexany/`.

## Open points for the user

- **Look**: lateral speed is up to 32 Cells per Sub-step against 1 for falling, so a dam collapses in about a second and water races across the floor; air pockets are briefly trapped and rise out. k is a per-World knob (k = 8 is visibly calmer and slower).
- **Hex misses the target** by about 1.4× (≈ 83 s against 60 s), while square meets it with room (32 s). On hex the dam collapses slowly at first (spread 776 at Tick 100 against 316 on square): a face Cell on an odd row has an Empty Cell below it, counts as unsupported, and drips down the face instead of leaving, blocking the rows below. Options: accept hex at ~85 s, let hex Worlds default to more Sub-steps, or prototype a hex-specific fix.
- **Non-local reach**: drop wake and steer look along a whole Empty run in the row. On the GPU that is one segmented scan per row (cost independent of reach), but a chunk can only sleep when no run that touches it changed, which widens chunk wake-up from neighbours to the whole row.
- **Hybrid bands**: the pass is row-local and reads the row below, so it fits the horizontal bands; the boundary row exchange has to carry the post-Margolus row below each band edge.
