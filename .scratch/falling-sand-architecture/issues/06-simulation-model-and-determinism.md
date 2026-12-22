# Design Simulation Model, Initial Elements, and Determinism Policy

Type: grilling
Status: resolved
Blocked by: 03, 05

## Question

Informed by [Research Falling-Sand Algorithms and Hexagonal Lattices](./03-research-falling-sand-algorithms.md) and [Decide Cell Geometry and Hexagonal Unit Scaling](./05-cell-geometry-and-hexagonal-scaling.md), what discrete cellular-automata model, data layout, and determinism guarantee should govern the initial **Elements** (empty, sand, water, gas) across ~1920×1080 (~2M **Cells**) at 60 FPS?

Specifically resolve:
- Exact rule behaviors and edge cases for **sand** (gravity, diagonal slide, sinking through water/gas), **water** (gravity, lateral dispersion, leveling), and **gas** (rising/buoyancy, lateral diffusion, ceiling behavior, displacing or swapping with empty/water/sand).
- Per-**Cell** state and memory layout (element ID, color variation/metadata, updated/clock bit, velocity/life hint, AoS vs. SoA, byte size per cell).
- Update/parallelism scheme (chunked 4-phase vs. double-buffered vs. Margolus/checkerboard) and how it reconciles CPU and GPU semantics.
- **Determinism policy**: Strict cross-backend determinism (CPU == GPU for same seed/inputs), per-backend determinism only, or non-deterministic fast path allowed?
- **Extensibility boundary**: How the rule/property representation stays open to future elements and eventual continuous properties (temperature, pressure, phase changes) without prematurely implementing them.

## Answer

Decided and recorded in [ADR-0003: Run one canonical Margolus block model on every backend, with strict cross-backend determinism](../../../docs/adr/0003-one-canonical-margolus-model-with-strict-determinism.md).

- **Determinism policy:** Strict cross-backend determinism. With the same seed and the same **Command** log, CPU, GPU, and hybrid produce a bit-identical grid. Rules use integers only.
- **Update scheme:** One canonical model on all backends: Margolus 2×2 blocks in storage space, for both square and hex `odd-r`. The offset cycles through `(0,0)`, `(1,1)`, `(1,0)`, `(0,1)`, one per **Sub-step**. The CPU parallelizes blocks within a phase, with no locks. This replaces the per-backend scheme suggested in the research (4-phase chunk stepping on CPU). Each **Lattice** gets its own mass-conservation test.
- **Initial Elements:** empty (acts as air and has no **Archetype**), sand (powder), water (liquid), gas (gas), and **Wall** (static, never moves). Density order: gas < empty < water < sand. **World** edges behave as **Wall** (closed box).
- **Rules:** One density-swap rule. Two adjacent **Cells** in a block swap if the upper one is denser than the lower one and neither is static. The **Archetype** only chooses which directions an **Element** tries:
  - powder: the "down" set, then the "down-diagonal" set (probability `slide`), never lateral.
  - liquid: like powder, then lateral (probability `disperse`) into any fluid other than itself.
  - gas: like liquid, but upward. Under a ceiling only lateral moves are left, so gas collects there.
  - static: none.
  - Sand sinking into water also uses a `sink` (drag) probability.
  - Directions are resolved per **Lattice**. Square: down = {S}, down-diagonal = {SW, SE}. Hex: down = {SW, SE}, no down-diagonal.
  - The hash picks whether left or right is tried first.
  - All probabilities are `u8` thresholds out of 256, stored in the **Element** property table.
- **Motion and timing:** No velocity or momentum: an **Element** moves at most one **Cell** per **Sub-step**. The **Tick** rate is fixed (60/s by default) with a fixed number of **Sub-steps** per **Tick**, both configurable. There is no variable `dt`; an overloaded backend runs in slow motion.
- **Commands:** External changes (brush strokes) are **Commands** scheduled for a **Tick**. They are applied at its start, in a canonical order. The seed plus the **Command** log replays a **World** exactly.
- **RNG:** One `pcg4d(block_x, block_y, global_substep, world_seed)` per block per **Sub-step** (128 bits). Randomness is keyed by position, not drawn from a sequence, so the order in which blocks are processed, and skipping blocks, never change the outcome.
- **Cell layout:** A 32-bit AoS word: `element: u8`, `shade: u8` (color variation fixed when the **Cell** is created and moved along with it), `state: u16` (reserved and zero in the MVP, for future **Transitions**). There is no clock bit. Continuous fields would go into separate SoA buffers later. About 8.3 MB per grid.
- **Sleeping:** Sleeping is an optimization that must not change results. A chunk sleeps only if no block in it can change under any hash value. A checksum test checks this, with sleeping on and off.
- **Extensibility boundary:** The **Archetypes** are a closed set, and each **Element** is a row in the property table. The amount of an **Element** changes only through **Commands** or declared **Transitions** (none in the MVP). The user wants phase changes (for example precipitation) in a later effort. The ticket 09 prototype adds one sample **Transition** to check that the model accepts them.
- **Left to prototype:** Exact densities, probabilities, the default number of **Sub-steps**, water leveling speed on wide basins (reopen the update scheme if it is unacceptable), and hex 2×2 block bias.
- **Domain vocabulary:** Added **Archetype**, **Wall**, **Sub-step**, **Command**, and **Transition** to `GLOSSARY.md`, and updated **Element**.
