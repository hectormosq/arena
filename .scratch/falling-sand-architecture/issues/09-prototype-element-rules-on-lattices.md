# Prototype Element Rules on Square and Hex Lattices

Type: prototype
Status: resolved
Blocked by: 06

## Question

Using the rules decided in [Design Simulation Model, Initial Elements, and Determinism Policy](./06-simulation-model-and-determinism.md), do sand, water, and gas look and behave acceptably on both **Lattices** (square and pointy-top hex `odd-r`), per [ADR-0002](../../../docs/adr/0002-lattice-and-cell-size-fixed-per-world.md)?

Specifically check, with a throwaway prototype at a few **Cell Sizes** (e.g., 1, 4, 16):
- Sand: hex SW/SE zig-zag fall and 60° piles vs. square piles; whether a probabilistic slide rule is needed to soften the hex angle.
- Water: lateral leveling speed and symmetry on each **Lattice**.
- Gas: rising and diffusion, and how it collects under ceilings.
- Whether the ~15% vertical stretch of hex **Cells** is visually acceptable, and whether any rule from ticket 06 must change as a result.
- Tuning values for [ADR-0003](../../../docs/adr/0003-one-canonical-margolus-model-with-strict-determinism.md): densities, `slide` / `disperse` / `sink` thresholds (`u8`/256), and the default **Sub-steps** per **Tick**.
- Whether Margolus water leveling across a wide basin (~1000 **Cells**) is acceptably fast; if not, the update scheme in ADR-0003 is reopened.
- Bias from hex 2×2 offset blocks (5 of 6 adjacencies per block, depending on row parity): do piles and leveling stay left/right symmetric?
- One sample **Transition** (gas condensing into water under a **Wall**, with a probability), to explore phase-change rules and confirm that the property table, `state: u16`, and the conservation invariant ("changes only through **Commands** or declared **Transitions**") accept it without redesign.

## Answer

Accepted by the user on 2026-12-22. Recorded as an amendment to [ADR-0003](../../../docs/adr/0003-one-canonical-margolus-model-with-strict-determinism.md).

- **Update scheme kept, with a Flow Direction added:** The 4-offset Margolus cycle stays. Under it, stateless lateral swaps cancel (the x alignment repeats), so fluids whose `flow` flag is set keep a left/right **Flow Direction** in `state` bits 0–1 and reverse it when blocked by a solid or by their own kind. Water has it on; gas is set during implementation tuning.
- **Leveling speed accepted:** About linear in width: ~1230 / 2550 / 5180 **Ticks** for basins 256 / 512 / 1024 **Cells** wide (~86 s for the widest), the same on both **Lattices**. More **Sub-steps** do not shorten it in **Ticks**.
- **Hex bias:** Resolved by the **Flow Direction** (water drift −0.2 **Cells**, against +4 to +6 without it). Sand piles are symmetric on both **Lattices**.
- **Pile angles and stretch accepted:** Square 45°; hex ~63° on screen (~60° on true hexagons). No softening rule; the experimental powder "creep" is not adopted.
- **Tuning defaults:** sand `slide` 255 / `sink` 96; water `slide` 255 / `disperse` 255 / `flow` on; gas `slide` 255 / `disperse` 192; 4 **Sub-steps** per **Tick**.
- **Transition:** A declared gas → water condensation under a **Wall** fits the property table, needs no `state` bits, and keeps conservation and replay exact.
- **Prototype (primary source):** [09-element-rules-on-lattices.prototype.html](../prototypes/09-element-rules-on-lattices.prototype.html). Git is not initialized, so it stays under `.scratch/` instead of on a throwaway branch.
- **Domain vocabulary:** Added **Flow Direction** to `GLOSSARY.md`.
- **Revised on 2026-12-22, after the user tried the prototype:** Sand `sink` lowered to 64 (the user wants it below 70). The condensation **Transition** stays out of the MVP. Velocity/momentum (waves), powder friction, phase changes, temperature, and pressure fields move to a later phase. The water/gas simulation looks right with default values, except that a lone surface **Cell** oscillates forever. That defect gets its own ticket. New **Elements** such as mercury need a well-defined **Element** model, which also gets its own ticket.

## Comments

### 2026-12-21: prototype built, awaiting the user's review (HITL)

Prototype: [09-element-rules-on-lattices.prototype.html](../prototypes/09-element-rules-on-lattices.prototype.html) (single file, double-click to open). The square and hex **Worlds** run side by side with the same seed and **Commands**, and the pure simulation module is in the first `<script>`.

Headless findings (Node, seed 12345, 4 **Sub-steps**):
- **Lateral swaps cancel under the ADR-0003 offset cycle.** `(0,0),(1,1),(1,0),(0,1)` gives x offsets 0,1,1,0, so the x partition repeats every second **Sub-step**. A symmetric lateral swap in the same block is then undone: water freezes into a 45° slope, the same shape as sand, and never levels. The classic diagonal cycle `(0,0),(1,1)` fixes square water (256-wide basin level in 670 **Ticks**) but breaks hex. Hex sand forms 88° columns, because each row parity then meets only one x alignment and some down links never occur. An 8-step cycle does not fix it either.
- **A persistent flow direction (2 bits of `state: u16`) fixes it** and keeps the 4-offset cycle. A liquid keeps a left/right direction, moves only that way, and turns around when blocked by a solid or by its own kind. Leveling then scales about linearly with width: 256 / 512 / 1024 Cells wide at depth 48 take about 1230 / 2550 / 5180 **Ticks** to level within 2 Cells (about 86 s at 60 **Ticks**/s for the 1024-wide basin). Square and hex give the same timings.
- **Hex water bias:** without flow direction, hex water drifts +4 to +6 Cells right of the pour point (on every seed tested) and square water does not. With flow direction the drift is −0.2 Cells. Hex sand piles stay perfectly symmetric.
- **Pile angles:** square 45°/45°. Hex 62°/63° on screen (≈59–60° on true hexagons), identical on every seed.
- **Transition:** gas condensing under a **Wall** works as a declared table row. Conservation holds and replay is deterministic on both **Lattices**, and the rule needs no `state` bits.
