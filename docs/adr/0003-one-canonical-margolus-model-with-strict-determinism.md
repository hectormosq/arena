# Run one canonical Margolus block model on every backend, with strict cross-backend determinism

Every **Simulation Backend** (CPU, GPU, and hybrid) advances a **World** with the same model: Margolus 2×2 blocks in storage space (square row-major or hex `odd-r`), whose alignment cycles through the offsets `(0,0)`, `(1,1)`, `(1,0)`, `(0,1)` across **Sub-steps**, with integer-only rules and a stateless `pcg4d(block_x, block_y, global_substep, world_seed)` hash as the only source of randomness. Given the same seed and the same **Command** log, all backends must produce a bit-identical grid. We chose this over the research baseline (64×64 chunks with 4-phase checkerboard stepping on CPU, Margolus on GPU) because two different models can never agree bit for bit. With one model, CPU and GPU can be tested against each other with checksums, the hybrid mode can split work freely, and runs can be replayed exactly.

## Considered Options

- **Per-backend models (4-phase chunk stepping on CPU, Margolus on GPU), deterministic only per backend:** Lets the CPU move a **Cell** several steps in place, which levels water faster, but CPU and GPU can only be compared statistically, and a hybrid split would show seams where the two models meet.
- **Non-deterministic fast path (race-decided GPU atomics, scatter claim/resolve):** Allows ballistic, multi-**Cell** motion, but runs diverge from one another, and bugs cannot be reproduced from a seed.
- **3-coloring for hex instead of 2×2 offset blocks:** Race-free on a hex **Lattice**, but needs a second kernel structure, which works against ADR-0002's goal of one shared grid and pipeline.

## Consequences

- No floating point anywhere in **Tick** advancement; every probability in the **Element** property table is a `u8` threshold out of 256. Which **Element** may displace which (only into less dense fluids, never through a powder) is set by ADR-0006.
- Since each block is processed exactly once per **Sub-step**, the **Cell** needs no clock bit. The **Cell** is one 32-bit word: `element: u8`, `shade: u8`, `state: u16`. Bits 0–1 of `state` hold the **Flow Direction** or **Rest**, and bits 2–3 a reversal counter (amended after the ticket 09 and ticket 10 prototypes, below); the other 12 bits are reserved and zero.
- No velocity: a **Cell** moves at most one **Cell** per **Sub-step**. Faster motion costs more **Sub-steps** per **Tick**. With **Flow Direction**, leveling time grows about linearly with basin width (about 5 200 **Ticks**, ~86 s at 60 **Ticks**/s, for a 1024-**Cell**-wide basin at depth 48), and the user accepted that. This figure is under review: the ticket 10 bench measured about 38 400 **Ticks** with the same code (see [Reconcile Water Leveling Speed](https://github.com/hectormosq/arena/issues/13)).
- **Commands** are applied only at the start of a **Tick**, in a canonical order. The **Tick** rate is fixed and never derived from frame time; an overloaded backend runs in slow motion instead of changing the result.
- Chunk sleeping is a pure optimization: a chunk sleeps only if no block in it can change under any hash value. Sleeping must give the same checksum as no sleeping. Because randomness is keyed by position, skipping blocks never shifts the randomness of other blocks.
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

- `state` bits 0–1: `00` no direction yet, `10` left, `11` right, `01` at **Rest**. Bits 2–3 count reversals.
- A **Cell** can tell surface from interior only from the block row where it sees its back neighbor: the **Cell** above it for a liquid, below it for a gas. From the other row, the reversal step does nothing.
- A surface **Cell** (its back neighbor is not its own **Element**) that is blocked while pointing at a solid or its own **Element** reverses and counts. At the third reversal it comes to **Rest** and makes no lateral moves.
- An interior **Cell** (its back neighbor is its own **Element**) never rests, and its counter stays 0. Blocked by its own **Element**, it forgets its direction (`00`) instead of reversing; blocked by a solid, it reverses. Seeing its own **Element** behind it also wakes a resting **Cell**.
- **Rest** suppresses lateral moves only. Falls and density swaps still apply, and any vertical move wakes the **Cell** and zeroes the counter.

Measured on both **Lattices** (bench and raw results on the throwaway branch [`prototype/10-rest-rule`](https://github.com/hectormosq/arena/tree/prototype/10-rest-rule/.scratch/falling-sand-architecture/prototypes/10-rest-rule)): leveling is at most 1 % slower, the final surface is within 1 **Cell**, a still lake has zero writes per **Sub-step**, a hole in its floor still drains it completely, and mass is conserved. Accepted residual: on hex, the partial top row freezes slightly right of center. A centered pour ends +1 to +6 **Cells** off (positive on every seed), against −0.2 for the bouncing rule, which never settles. The per-**Lattice** tests bound this drift to under 10 **Cells** for a centered pour 1024 **Cells** wide.

Considered and rejected:
- **Rest at the first reversal (N = 1):** Surface **Cells** stop before reaching a step down, so leveling stalls (spread 137–200 **Cells**), and the bottom row of a lake does not drain through a hole (2–3 %).
- **N = 2:** Same as N = 3 on every criterion except a slightly larger hex drift (mean +4.3 against +3.6). N = 3 costs no extra bits.
- **Adhesion (run to a solid and stick):** A **Cell** would stick to the step up of a slope, which brings the leveling stall back, and a lone drop needs seconds to cross a wide **World**.
- **Counting every reversal:** Interior **Cells** would come to **Rest**, and a lake would not drain through a new hole.
- **Pressure propagation (hydrostatic pressure, mass-based water, pressure projection):** This is the physically grounded way for a drop to stop, since a flat surface has no pressure gradient. It is outside the MVP boundary above, and the user wants to explore it in a later phase.
