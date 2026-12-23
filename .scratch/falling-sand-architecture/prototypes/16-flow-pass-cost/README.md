# PROTOTYPE: Flow pass cost and chunk sleeping at 2M Cells (ticket "Measure the Flow Pass Cost and Chunk Sleeping at 2M Cells")

Throwaway. This branch is never merged. Whatever is decided goes into the ADRs on `main`.

**Question.** Does the row-local flow pass (ADR-0003, ticket 14 amendment) fit the 60 FPS budget on the CPU backend at the reference size (1920 × 1080, ~2M Cells, Cell Size 1, 4 Sub-steps)? And what wake-up rule does chunk sleeping need, now that the pass looks along whole Empty runs of a row?

## Files

- `src/main.rs`: Rust port of the ticket 14 final rule (Margolus Sub-step + flow pass), `rayon` or a spinning pool, 64 × 64 chunks, exact sleeping, reference scenes, timing. One file, no tests.
- `sim14.js`: unchanged copy of `prototypes/14-lateral-flow/sim.js` (the reference). `js_check.js` runs it on the same scenes.
- `build.sh`, `run.sh`: build and run inside `rust:1-slim` (Docker Desktop, WSL2). `./build.sh`, then `./run.sh --scene dam --exec spin --threads 8`.
- `compare_js.sh`: Rust vs `sim14.js` checksums every 10 Ticks, sleeping off and on.
- `bench.sh`: the reference matrix → `results/<scene>_h<hex>_<exec><threads>_s<sleep>.json`.
- `check_sleep.sh`: sleeping on vs off at 1920 × 1080 → `results/check_sleep.jsonl`.
- `./run.sh --forkjoin --exec rayon|spin --threads N`: cost of an almost empty parallel region.

Scenes (Commands identical in Rust and JS): `dam` (left eighth full from 20 % of the height, ADR-0003 target shape), `pour` (water and sand streams 8 wide at 1/3 and 2/3), `lake` (still lake, bottom tenth, timed after 900 Ticks), `asleep` (still lake plus a Wall shelf, then a sand trickle 4 wide onto the shelf; timed after 900 Ticks, spills into the lake around Tick 2 300).

## Environment (read the numbers with this in mind)

AMD Ryzen 7 3700X (8 cores / 16 threads, Zen 2), Linux container under Docker Desktop / WSL2 on Windows 11, Rust 1.100 stable, `--release`, LTO, generic x86-64 (no `target-cpu=native`). **Not Windows native**: the compute itself should be close, but thread wake-up in the VM is very slow (below). The figures must be rechecked natively once the MSVC toolchain is installed.

## Correctness

- **Port = reference:** 10 scenes (dam, pour, asleep, lake, gas; square and hex; 130 × 70 to 256 × 128) give the same checksum as `sim14.js` at every 10th Tick, with sleeping off and on (20 / 20 MATCH).
- **Sleeping changes nothing at 1920 × 1080:** every scene on both Lattices gives an identical checksum every 10 Ticks with sleeping on and off (2 000 to 2 900 Ticks each), and mass is conserved.

## Results (1920 × 1080, 4 Sub-steps, 8 threads, ms per Tick; budget 16.7)

| Lattice | Scene | exec | sleep | mean | p50 | p95 | max | Margolus | flow | flow share | chunks awake | rows run |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| square | dam | spin | off | 4.83 | 4.40 | 8.84 | 30.1 | 2.36 | 2.47 | 0.51 | 1.000 | 1.000 |
| square | dam | spin | on | 1.64 | 1.06 | 5.87 | 31.1 | 0.35 | 1.28 | 0.78 | 0.066 | 0.064 |
| square | pour | spin | off | 5.93 | 6.06 | 7.16 | 14.5 | 2.43 | 3.50 | 0.59 | 1.000 | 1.000 |
| square | pour | spin | on | 4.09 | 4.24 | 5.14 | 8.3 | 0.61 | 3.47 | 0.85 | 0.152 | 0.927 |
| square | lake | spin | off | 4.09 | 4.05 | 5.26 | 6.9 | 2.24 | 1.86 | 0.45 | 1.000 | 1.000 |
| square | lake | spin | on | 0.13 | 0.12 | 0.17 | 0.3 | 0.03 | 0.10 | 0.79 | 0.000 | 0.000 |
| square | asleep | spin | off | 3.93 | 4.00 | 4.84 | 9.8 | 2.19 | 1.74 | 0.44 | 1.000 | 1.000 |
| square | asleep | spin | on | 0.80 | 0.49 | 1.83 | 2.1 | 0.14 | 0.66 | 0.82 | 0.035 | 0.469 |
| hex | dam | spin | off | 10.69 | 9.93 | 16.67 | 81.1 | 2.93 | 7.74 | 0.73 | 1.000 | 1.000 |
| hex | dam | spin | on | 7.80 | 6.80 | 14.74 | 44.5 | 0.78 | 7.01 | 0.90 | 0.154 | 0.370 |
| hex | pour | spin | off | 7.27 | 7.13 | 8.65 | 79.1 | 3.02 | 4.25 | 0.58 | 1.000 | 1.000 |
| hex | pour | spin | on | 4.34 | 4.57 | 5.33 | 6.0 | 0.76 | 3.57 | 0.82 | 0.188 | 0.928 |
| hex | lake | spin | on | 0.15 | 0.13 | 0.23 | 1.1 | 0.03 | 0.12 | 0.79 | 0.000 | 0.000 |
| hex | asleep | spin | on | 1.13 | 0.71 | 2.23 | 3.0 | 0.19 | 0.94 | 0.83 | 0.045 | 0.667 |

`rayon` (pool.install, 8 threads), same scenes with sleeping on: 4.0 to 12.7 ms mean, and 5.1 ms even for a still lake where nothing runs: that is thread wake-up, not work. Full rows in `results/`.

Scaling (square dam, first 300 Ticks, sleeping off, spin): 1 thread 43.4 ms, 4 threads 12.2, 8 threads 7.7, 16 threads 21.6 (SMT threads compete with the host and the VM; p95 70 ms).

The square dam levels within 2 Cells by Tick 2 000 (ADR-0003: 1 930), and the hex one is at spread 107 then (ADR-0003: ~5 000 Ticks).

## Findings

1. **Budget: fits on square with room, hex is at the edge.** The default Lattice peaks at p95 8.8 ms with sleeping off (dam break), 5.9 with it on. Hex's worst case (the first ~300 Ticks of the dam break, 12–16 ms per Tick) touches the budget; its flow pass costs about 3× square's because the dam keeps more rows active for longer and support reads two Cells. The `max` column (30–80 ms) is single Ticks at the start of a run or VM hiccups; p95 is the figure to judge by.
2. **The flow pass dominates the CPU Tick:** 45–60 % with sleeping off and 78–90 % with it on. Margolus sleeps by chunk (a pour keeps 15 % of chunks awake), but the pass sleeps by row, and a falling stream dirties every row it crosses (93 % of rows run in a pour). In absolute terms it still fits, so this is the ADR-0003 "revisit if the row scan dominates" trigger in share, not in budget.
3. **Fork-join overhead decides the executor.** An almost empty region costs 830 µs with rayon when it is driven from outside the pool, 12 µs (p50) when the Tick runs inside `pool.install`, and 6 µs with a spinning pool. With 8 regions per Tick (2 per Sub-step), the first option alone would cost ~7 ms per Tick here. In the VM, rayon inside `install` still loses 2–5 ms per Tick to parked threads, and the spinning pool does not. Natively the gap should be much smaller, but the rule holds: run the whole Tick inside the worker pool, with one thread per physical core.
4. **Exact wake-up rule, measured:**
   - *Margolus*: a block is **live** if it wrote anything or if a gate with 0 < p < 256 had its preconditions met (it could fire under another hash; e.g. sand `sink` 64, gas `disperse` 192). A chunk with no live block in 4 consecutive processed Sub-steps (every offset once) sleeps. Any Cell write (Margolus, flow pass, Command) wakes every chunk whose blocks read that Cell: the chunk holding it, plus the left / upper neighbour when the Cell sits on the chunk's first column / row (blocks are owned by the chunk of their top-left Cell, so a chunk reads a 1-Cell halo to the right and below).
   - *Flow pass*: whether a row's pass changes anything does not depend on the hash (steer, aim, drop wake and glide always write when they trigger; the hash only picks which way). So a row is skipped while its last pass changed nothing and neither it nor the row below was written since. The pass's own writes wake chunks through the rule above, so a change far along an Empty run wakes only the chunks that actually change.
   - The "wake the whole row" concern in ADR-0003 is real for the pass's **scan** (the row runs again) but not for **chunks**: no chunk is woken unless one of its Cells is written.

## Not tried (possible optimisations, none needed for the budget)

- Segment-level flow sleeping: split a row at non-fluid Cells, or track a dirty x-span and extend it over the enclosing liquid run and its two Empty runs, so a falling stream does not rerun the whole row.
- `target-cpu=native`, SIMD scans for "any flowing liquid in the row" and for Empty runs, or skipping the second scan of the row in `flow_row`.
- Bounded reach or fewer Sub-steps on the CPU: not needed with these figures.
