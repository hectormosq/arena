# Decide Cell Geometry and Hexagonal Unit Scaling

Type: grilling
Status: resolved
Blocked by: 03

## Question

Informed by [Research Falling-Sand Algorithms and Hexagonal Lattices](./03-research-falling-sand-algorithms.md), how should the simulation lattice and visual unit scaling work for the requirement "each pixel is one unit by default, and unit size can expand hexagonally"?

Specifically resolve:
- **Simulation lattice**: Square (4/8-neighbor) only, hexagonal (6-neighbor) only, or configurable/swappable lattice modes?
- **Meaning of hexagonal expansion**: Visual hex rendering/stamping of multi-pixel **Cells**, coarser simulation resolution with hex-shaped units, zoom-driven hex display, or true hex-coordinate simulation?
- **1 px = 1 unit base case**: Exact rule for how a unit collapses back to a single pixel when scale = 1 (and whether transitions between scale levels preserve simulation state or reset/resample).
- **Domain vocabulary**: Sharpen and record canonical terms (`Unit`, `Lattice`, `Hex Footprint`, etc.) in `GLOSSARY.md`.
- **Validation need**: Decide whether a throwaway `prototype` ticket should be spun up to visually compare hex vs. square sand/water/gas behavior and scaling feel before locking the choice.

## Answer

Decided and recorded in [ADR-0002: Fix Lattice and Cell Size per World, with one grid shape for square and hex](../../../docs/adr/0002-lattice-and-cell-size-fixed-per-world.md).

- **Simulation lattice:** Configurable per **World** at creation, not at runtime. Square (8-neighbor) is the default reference; pointy-top hexagonal (6-neighbor, stored as `odd-r`) is the second mode behind the same **Simulation Backend** contract. **Element** rules are written against **Lattice**-independent directions.
- **Meaning of hexagonal expansion:** Two separate concepts. **Cell Size** is a **World** parameter that sets simulation resolution (an integer 1–32 px, default 1); **Zoom** is purely visual, using an analytic `pixel_to_hex` + `hex_round` display shader that shares its transform with brush picking. Brush shapes are left to the interaction fog.
- **1 px = 1 unit base case:** Both **Lattices** use a `floor(W / N) × floor(H / N)` grid. At **Cell Size** 1 every **Cell** is one pixel; hex **Cells** are drawn ~15% taller than regular hexagons at every size (no special case). **World** dimensions and **Cell Size** are fixed at creation: changing them creates a new **World** (no resample), and resizing the window only changes the view.
- **Domain vocabulary:** Added **World**, **Lattice**, **Cell Size**, and **Zoom** to `GLOSSARY.md`; "Unit" is avoided because it conflated **Cell Size** and **Zoom**.
- **Validation need:** No prototype blocks this decision. The prototype now validates hex/square rule feel, so it became [Prototype Element Rules on Square and Hex Lattices](./09-prototype-element-rules-on-lattices.md), blocked by [Design Simulation Model, Initial Elements, and Determinism Policy](./06-simulation-model-and-determinism.md).
