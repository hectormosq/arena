# Fix Lattice and Cell Size per World, with one grid shape for square and hex

Each **World** chooses its **Lattice** (square by default, or pointy-top hexagonal stored as `odd-r`) and an integer **Cell Size** (1–32 px, default 1) when it is created; changing either creates a new **World**, and resizing the window only changes the view. Both **Lattices** use the same `floor(W / N) × floor(H / N)` row-major grid, so hexagonal **Cells** are drawn about 15% taller than regular hexagons, and at **Cell Size** 1 every **Cell** is exactly one pixel. **Zoom** is separate and purely visual: an analytic `pixel_to_hex` + `hex_round` display shader whose transform is shared with brush picking. We chose this so that the two **Lattices** can be compared fairly (same **Cell** count, same chunking and buffers, **Element** rules written against abstract directions), and so that no resample can break mass conservation.

## Considered Options

- **Square only / hexagonal only:** Simpler, but loses the side-by-side comparison of 8- vs. 6-neighbor behavior that is a core learning goal of this **Sandbox**.
- **Lattice switchable at runtime:** Requires resampling **Cells** between geometries; rejected for its cost and for little value.
- **Regular hexagons (`rows = H / (0.866 · N)`):** Geometrically exact, but gives the hex **World** ~15% more **Cells** than the square one and makes **Cell Size** 1 a special case (no half-pixel stagger exists).
- **Resampling Cell Size in place:** Merging or splitting **Cells** of mixed **Elements** breaks mass conservation; deferred to its own decision if ever needed.

## Consequences

- Two neighbor tables and two race-free GPU partitioning schemes (Margolus 2×2 for square, 3-coloring or offset blocks for hex), each needing its own mass-conservation test.
- **Element** rules must be expressed in **Lattice**-independent directions (down, down-diagonal, lateral, up), resolved per **Lattice**.
- Hex visuals are slightly stretched vertically; accepted in exchange for one sizing rule that holds at every **Cell Size**.
