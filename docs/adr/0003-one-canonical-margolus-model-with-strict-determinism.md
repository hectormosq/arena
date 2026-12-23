# Run one canonical Margolus block model on every backend, with strict cross-backend determinism

Every **Simulation Backend** (CPU, GPU, and hybrid) advances a **World** with the same model: Margolus 2×2 blocks in storage space (square row-major or hex `odd-r`), whose alignment cycles through the offsets `(0,0)`, `(1,1)`, `(1,0)`, `(0,1)` across **Sub-steps**, with integer-only rules and a stateless `pcg4d(block_x, block_y, global_substep, world_seed)` hash as the only source of randomness. Given the same seed and the same **Command** log, all backends must produce a bit-identical grid. We chose this over the research baseline (64×64 chunks with 4-phase checkerboard stepping on CPU, Margolus on GPU) because two different models can never agree bit for bit. With one model, CPU and GPU can be tested against each other with checksums, the hybrid mode can split work freely, and runs can be replayed exactly.

## Considered Options

- **Per-backend models (4-phase chunk stepping on CPU, Margolus on GPU), deterministic only per backend:** Lets the CPU move a **Cell** several steps in place, which levels water faster, but CPU and GPU can only be compared statistically, and a hybrid split would show seams where the two models meet.
- **Non-deterministic fast path (race-decided GPU atomics, scatter claim/resolve):** Allows ballistic, multi-**Cell** motion, but runs diverge from one another, and bugs cannot be reproduced from a seed.
- **3-coloring for hex instead of 2×2 offset blocks:** Race-free on a hex **Lattice**, but needs a second kernel structure, which works against ADR-0002's goal of one shared grid and pipeline.

## Consequences

- No floating point anywhere in **Tick** advancement; every probability in the **Element** property table is a `u8` threshold out of 256. Which **Element** may displace which (only into less dense fluids, never through a powder) is set by ADR-0006.
- Since each block is processed exactly once per **Sub-step**, the **Cell** needs no clock bit. The **Cell** is one 32-bit word: `element: u8`, `shade: u8`, `state: u16`. Bits 0–1 of `state` hold the **Flow Direction** or **Rest**, and bits 2–5 a reversal counter (amended after the ticket 09, 10, and 14 prototypes, below); the other 10 bits are reserved and zero.
- No velocity: a **Cell** falls or rises at most one **Cell** per **Sub-step**, so faster vertical motion costs more **Sub-steps** per **Tick**. Sideways, a fluid **Cell** may travel up to k **Cells** per **Sub-step** in the row-local flow pass that follows each Margolus **Sub-step** (amendment after the ticket 14 prototype, below). With that pass, the reference dam break levels within 2 **Cells** in 1 930 **Ticks** (32 s) on the square **Lattice**, which meets the target set after ticket 13; hex takes about 5 000 (~83 s), which is accepted.
- **Commands** are applied only at the start of a **Tick**, in a canonical order. The **Tick** rate is fixed and never derived from frame time; an overloaded backend runs in slow motion instead of changing the result.
- Chunk sleeping is a pure optimization: a chunk sleeps only if no block in it can change under any hash value. Sleeping must give the same checksum as no sleeping. Because randomness is keyed by position, skipping blocks never shifts the randomness of other blocks. The flow pass sleeps by row, not by chunk, and a chunk wakes only when one of the **Cells** it reads is written (rule in the ticket 16 amendment).
- The hex 2×2 offset blocks do not hold all six neighbor links equally (a block has 5 of the 6 possible adjacencies, which differ by row parity). Any bias this causes has to be measured, and each **Lattice** needs its own mass-conservation test.

## Amendment (ticket 09 prototype): Flow Direction

The offset cycle `(0,0)`, `(1,1)`, `(1,0)`, `(0,1)` repeats the x alignment on consecutive **Sub-steps** (x offsets 0, 1, 1, 0). When lateral moves are stateless, the second **Sub-step** undoes each symmetric lateral swap, so water freezes into a 45° slope and never levels. On hex it also drifts about +5 **Cells** to the right. We keep the cycle and add a **Flow Direction**: an **Element** whose `flow` flag is set in the property table stores a left/right direction in `state` bits 0–1 (bit 1 = has a direction, bit 0 = right). The direction is chosen by the block hash the first time the **Element** gets a lateral chance. Afterwards it moves laterally only that way, and it reverses when its block shows a solid or its own **Element** on that side. Water has `flow` on. Gas was not measured with it; its default is set during implementation tuning.

Considered and rejected in the prototype:
- **Classic diagonal cycle `(0,0)`, `(1,1)`:** Levels square water, but on hex each row parity meets only one x alignment, so some down links never occur and sand forms 88° columns.
- **8-step cycle (each diagonal pair twice):** Still undoes lateral swaps, and the hex drift grows to +12 **Cells**.
- **Lateral "creep" for powders to soften the hex pile angle:** Not adopted. The hex pile (~63° on screen, ~60° on true hexagons) was accepted as is.

Tuning defaults, accepted after the user tried the prototype: sand `slide` 255 and `sink` 64 (the user wants it below 70, because sand grains are loose); water `slide` 255, `disperse` 255, `flow` on; gas `slide` 255, `disperse` 192; 4 **Sub-steps** per **Tick**. A declared **Transition** (gas → water under a **Wall**, 8/256 per **Sub-step**) fit the property table with no redesign and needed no `state` bits. Conservation and replay held on both **Lattices**. Even so, the MVP ships no **Transitions**.

MVP boundary, confirmed by the user: no velocity or momentum (so no waves when pouring), no friction or settling dynamics for powders, no phase changes or precipitation, no temperature, no pressure fields. They move to a later phase. Within the MVP, a denser **Element** sinks through a liquid faster only through its own `sink` value; free fall through empty space stays one **Cell** per **Sub-step** for every **Element**. One defect stays in scope: an isolated fluid **Cell** that bounces forever under its **Flow Direction** must come to rest, so that its chunk can sleep.

## Amendment (ticket 10 prototype): Rest

Under **Flow Direction**, an isolated fluid **Cell** on a surface bounces between obstacles forever. The border of a still lake also keeps changing: a **Cell** that touches the floor or a wall reverses on every processed **Sub-step**, twice per **Tick**, so the grid looks still from **Tick** to **Tick** but its chunks can never sleep (about 214 000 writes per 60 **Ticks** in a still 1024 × 512 lake). We add **Rest**, using only `state` bits:

- `state` bits 0–1: `00` no direction yet, `10` left, `11` right, `01` at **Rest**. Bits 2–3 count reversals (widened to bits 2–5 after ticket 14).
- A **Cell** can tell surface from interior only from the block row where it sees its back neighbor: the **Cell** above it for a liquid, below it for a gas. From the other row, the reversal step does nothing.
- A surface **Cell** (its back neighbor is not its own **Element**) that is blocked while pointing at a solid or its own **Element** reverses and counts. At the third reversal (the fifteenth since ticket 14) it comes to **Rest** and makes no lateral moves.
- An interior **Cell** (its back neighbor is its own **Element**) never rests, and its counter stays 0. Blocked by its own **Element**, it forgets its direction (`00`) instead of reversing; blocked by a solid, it reverses. Seeing its own **Element** behind it also wakes a resting **Cell**.
- **Rest** suppresses lateral moves only. Falls and density swaps still apply, and any vertical move wakes the **Cell** and zeroes the counter.

Measured on both **Lattices** (bench and raw results on the throwaway branch [`prototype/10-rest-rule`](https://github.com/hectormosq/arena/tree/prototype/10-rest-rule/.scratch/falling-sand-architecture/prototypes/10-rest-rule)): leveling is at most 1 % slower, the final surface is within 1 **Cell**, a still lake has zero writes per **Sub-step**, a hole in its floor still drains it completely, and mass is conserved. Accepted residual: on hex, the partial top row freezes slightly right of center. A centered pour ends +1 to +6 **Cells** off (positive on every seed), against −0.2 for the bouncing rule, which never settles. The per-**Lattice** tests bound this drift to under 10 **Cells** for a centered pour 1024 **Cells** wide.

Considered and rejected:
- **Rest at the first reversal (N = 1):** Surface **Cells** stop before reaching a step down, so leveling stalls (spread 137–200 **Cells**), and the bottom row of a lake does not drain through a hole (2–3 %).
- **N = 2:** Same as N = 3 on every criterion except a slightly larger hex drift (mean +4.3 against +3.6). N = 3 costs no extra bits.
- **Adhesion (run to a solid and stick):** A **Cell** would stick to the step up of a slope, which brings the leveling stall back, and a lone drop needs seconds to cross a wide **World**.
- **Counting every reversal:** Interior **Cells** would come to **Rest**, and a lake would not drain through a new hole.
- **Pressure propagation (hydrostatic pressure, mass-based water, pressure projection):** This is the physically grounded way for a drop to stop, since a flat surface has no pressure gradient. It is outside the MVP boundary above, and the user wants to explore it in a later phase.

## Amendment (ticket 13): Leveling speed corrected and reopened

The leveling figures recorded after the ticket 09 prototype (1 230 / 2 550 / 5 180 **Ticks** for basins 256 / 512 / 1024 wide, "at depth 48") were measured in basins 64 **Cells** tall. The dam was 48 **Cells** tall, but the lake's final depth was 6. Its own code, rerun unchanged, reproduces them exactly, and gives about 38 400 **Ticks** at a final depth of 48. Leveling time is about 3.1 · W · d / S **Ticks** (W = width, d = final depth, S = **Sub-steps** per **Tick**), the same on both **Lattices**. Unlike the ticket 09 record, more **Sub-steps** do shorten it in **Ticks**, in exact proportion (1 / 2 / 4 / 8 / 16 **Sub-steps**: 20 720 / 10 360 / 5 180 / 2 590 / 1 300 **Ticks**, for 1024 × 64). The spread falls linearly, so the surface stays a visible ramp for most of that time. The earlier acceptance of leveling rested on the wrong figure and is withdrawn.

The acceptance target is now: on the 1920 × 1080 reference **World** at **Cell Size** 1 (the ADR-0002 default, kept) with 4 **Sub-steps**, a dam break of the left eighth whose lake ends at 1/10 of the height levels within 2 **Cells** in at most 60 s, inside the 2M **Cells** at 60 FPS budget. A fall across the screen must still take at least about 1 s. Today's rule needs about 44 min for this, so the lateral rule is reopened in [Prototype Faster Lateral Fluid Flow](https://github.com/hectormosq/arena/issues/14). The current rule remains the baseline to compare against.

Considered and rejected:
- **More Sub-steps per Tick:** Falling and lateral flow both move one **Cell** per **Sub-step**, so **Sub-steps** speed both up together. Leveling always takes about 595 / N times as long as a fall across the screen. At **Cell Size** 1, even 16 **Sub-steps** need about 11 min. A **World** may still choose up to 16 **Sub-steps** (fixed per **World**, ADR-0004), but they do not count toward the target, and the performance target is held at 4.
- **A coarser default Cell Size (4 with 16 Sub-steps, or 8 with 4):** Meets 60 s (about 42 s and 41 s), but a fall across the screen takes 0.3–0.6 s, and the 2M-**Cell** **World** at 1 px per **Cell** would no longer be the default.

## Amendment (ticket 14 prototype): Flow pass

Leveling was limited by flux, not by how fast one **Cell** moves. Only the top of each terrace can move sideways (interior **Cells** are blocked by their own **Element**), so about one **Cell** per **Sub-step** crosses any column, in single file, and time grows with W · d. Faster single **Cells** alone (up to k **Cells** per **Sub-step**, any k from 4 to 64) gave about the same time.

We add a row-local **flow pass** after each Margolus **Sub-step**. Only **Elements** with `flow` on and the liquid **Archetype** take part. Each row reads the row below as it was before the pass, so the result does not depend on row order (checked bit-identical when run bottom-up from a snapshot) and a GPU can run one thread group per band of rows, processed top to bottom, copying only the row under each band (ADR-0007). A **Cell** is *supported* when no **Cell** below it (neither of the two, on hex) holds a lighter fluid; a *step down* is an Empty **Cell** that is not supported.

1. **Steer:** a run of liquid in the row whose neighboring Empty run holds a step down on exactly one side turns, as a whole, toward that side; each supported **Cell** of the run takes that **Flow Direction** and clears its counter.
2. **Aim:** a supported **Cell** with no direction yet and Empty beside it faces that side (the hash breaks a tie).
3. **Drop wake:** a supported resting **Cell** whose neighboring Empty run holds a step down faces it (the hash breaks a tie) and clears its counter. A level lake has no step down, so it stays at **Rest**.
4. **Glide and leap:** a supported **Cell** with a direction moves up to k = 32 **Cells** through Empty **Cells** only. A run that starts over open air (leaving a face) may keep crossing air; once it has passed over support, it stops on the next step down and falls from there.
5. **Platoon:** a **Cell** directly behind a moving **Cell** with the same direction moves by the same amount, up to 64 **Cells** behind the head.
6. Two heads facing each other across one gap split it; `pcg4d(x, y, global_substep, world_seed ^ salt)` gives an odd middle **Cell** to one side. The write-back is a permutation (movers to their targets, displaced Empty **Cells** to the vacated places in order), so mass is conserved by construction.

**Rest** now needs 15 reversals instead of 3; the counter uses `state` bits 2–5. With 3, fast **Cells** came to **Rest** on the terraces and leveling stalled at a spread of 10–13 **Cells**.

Measured with 4 **Sub-steps** (bench and raw results on the throwaway branch [`prototype/14-lateral-flow`](https://github.com/hectormosq/arena/tree/prototype/14-lateral-flow/.scratch/falling-sand-architecture/prototypes/14-lateral-flow)): the reference dam break levels within 2 **Cells** in 1 930 **Ticks** (32 s) on square, against about 160 700 before; on hex the spread is still 8 at 4 000 **Ticks**, about 5 000 (~83 s) extrapolated. Both **Lattices** conserve mass, replay exactly, reach zero writes in a still lake, drain a lake completely through a hole in its floor, and keep a centered pour within the 10-**Cell** drift bound (hex −0.8 to −4.6, now leaning left; square within ±0.9). Falling is unchanged, so a fall across the screen still takes about 4.5 s.

Accepted by the user:
- **k = 32**, although water now moves sideways up to 32 times faster than it falls: a dam collapses in about a second, and air pockets are briefly trapped and rise out.
- **Hex misses the target by about 1.4×.** The target applies to the default **Lattice** (square, ADR-0002), and hex was only to be measured. On hex the dam collapses slowly at first, because a face **Cell** on an odd row has an Empty **Cell** below it, counts as unsupported, and drips down the face instead of leaving. A hex-specific fix is deferred.
- **Reach along the whole Empty run** for steer and drop wake. On the GPU this is one segmented scan per row (ADR-0007), at the same cost for any reach. Sleeping still never changes the result. A change along a run makes the whole row rescan, but it wakes only the chunks whose **Cells** the pass actually writes. Kept after ticket 16 measured the CPU cost (below).
- **Cost:** the pass adds about one more read and write of the grid per **Sub-step**. In the unoptimized JS prototype it took 2.7× (square) and 6.7× (hex) the time of a Margolus **Sub-step**; the CPU backend at 2M **Cells** was measured in ticket 16 (below).

Considered and rejected:
- **Glide alone (up to k Cells along support, any k):** Flux stays single file, so time barely changes with k; fast **Cells** come to **Rest** on terraces and leveling stalls.
- **Several lateral micro-passes per Sub-step:** The same **Rest** stall, and k full-grid passes cost more than one row pass.
- **Leap without stopping after support:** Water skated over a hole and bounced across it forever.
- **Drop wake within 64 Cells:** 7 % of a lake stayed stranded on a shelf when the gap to the hole grew past 64 **Cells**; within 256, 1–6 **Cells** remained.
- **Hex support from one Cell below:** Faster at first, slower overall (960 × 540: 2 020 **Ticks** against 1 340).
- **More Sub-steps for hex Worlds:** Not measured; would cost about 50 % more per **Tick**, and the ticket 13 decision keeps extra **Sub-steps** out of the target.

## Amendment (ticket 16 prototype): CPU cost of the flow pass, and the sleeping rule

A Rust + `rayon` port of the ticket 14 rule, bit-identical to the JS prototype, was timed at 1920 × 1080, **Cell Size** 1, 4 **Sub-steps** and 64 × 64 chunks. It ran on 8 threads (Ryzen 7 3700X, in a Linux container under WSL2, so the figures are to be rechecked natively). Bench and raw results are on the throwaway branch [`prototype/16-flow-pass-cost`](https://github.com/hectormosq/arena/tree/prototype/16-flow-pass-cost/.scratch/falling-sand-architecture/prototypes/16-flow-pass-cost).

- **Budget:** on square, the worst p95 wall time per **Tick** is 8.8 ms with sleeping off (dam break) and 5.9 ms with it on, against 16.7 ms. A still lake costs 0.13 ms. On hex, the dam break reaches a p95 of 16.7 ms with sleeping off and 14.7 ms with it on during its first ~300 **Ticks**. Hex is not the default **Lattice**, so this is accepted, and its cost moves to the hex flow tuning of the next phase.
- **The flow pass dominates the CPU Tick:** 45–60 % of it with sleeping off, 78–90 % with sleeping on. Since it still fits the budget, the whole-run reach, k = 32 and 4 **Sub-steps** are kept. Row-segment sleeping (so that a falling stream does not rescan whole rows: 93 % of rows run in a pour while 15 % of chunks are awake) is left to the implementation as an optimization.

The sleeping rule, checked bit-identical with sleeping on and off on every reference scene and both **Lattices**:

- A block is **live** if it writes anything, or if a probability gate with 0 < p < 256 had its preconditions met (another hash could make it fire; e.g. sand `sink` 64, gas `disperse` 192). A chunk owns the blocks whose top-left **Cell** it holds, so it reads a 1-**Cell** halo to the right and below. A chunk with no live block in 4 consecutive processed **Sub-steps** (every offset once) sleeps.
- Every **Cell** write (Margolus, flow pass, or **Command**) wakes each chunk that reads that **Cell**: its own chunk, and the left or upper neighbor when the **Cell** sits on the chunk's first column or row. Wake-ups are merged after each phase, so that a chunk going to sleep cannot hide a write made in the same phase.
- The flow pass sleeps by row. Whether a row's pass changes anything does not depend on the hash: every trigger writes, and the hash only picks a side. A row is therefore skipped while its last pass changed nothing and neither it nor the row below was written since.

Considered and rejected:
- **Bounded reach for steer and drop wake, or fewer Sub-steps on the CPU:** not needed at these figures, and ticket 14 showed that a reach of 64 strands water.
- **Waking chunks along the whole Empty run:** not needed, since the pass's own writes wake exactly the chunks that change.
