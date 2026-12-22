# Research Falling-Sand Algorithms and Hexagonal Lattices

Type: research
Status: resolved

## Question

What are the proven algorithms, data layouts, and coordinate representations for high-performance falling-sand cellular automata (~2M+ **Cells** at 60 FPS) across multithreaded CPU, GPU compute, and **both** square and hexagonal lattices?

Investigate authoritative primary sources, engine talks, and technical papers covering:
1. **CPU parallel falling-sand simulation**:
   - Chunking, dirty rectangles / active regions, sleeping chunks.
   - Race-free parallelism (checkerboard / 4-phase chunk stepping, double buffering vs. in-place mutation).
   - Memory layout (AoS vs. SoA, compact cell structs, cache locality, SIMD applicability).
2. **GPU compute falling-sand simulation**:
   - Margolus neighborhoods, checkerboard / multi-pass gather-vs-scatter updates.
   - Atomic contention and race-free swap patterns for sand, water, and gas.
   - How GPU determinism behaves (hash-based RNG per cell-tick vs. race-dependent writes) and performance cost.
3. **Hexagonal lattices vs. square lattices**:
   - Standard coordinate systems (offset odd-r/even-r, axial, cube) and memory mapping to flat 2D arrays / GPU buffers.
   - Gravity and diagonal-slide behavior on a 6-neighbor hex grid vs. 8-neighbor square grid (visual bias, pile angles, water leveling, gas diffusion).
   - Pixel-to-hex mapping and multi-pixel hexagonal scaling (how a unit maps cleanly to 1×1 px at base scale and expands hexagonally when scaled up).

Save findings to `.scratch/falling-sand-architecture/research/falling-sand-algorithms.md` with primary-source citations.

## Answer

A 2M-**Cell** **Sandbox** (e.g., 1920×1080 × 4 bytes ≈ 8.3 MB/grid, ~0.99 GB/s for one full read+write pass at 60 **Ticks**/s) is constrained by branching, synchronization, atomic contention, and multi-pass amplification rather than raw byte capacity.

- **Multithreaded CPU Simulation Backend**: Partition the grid into **64×64 chunks** with **dirty rectangles** and sleeping chunks, stepped via a **4-phase checkerboard** schedule (*Noita* GDC 2019 pattern) so non-adjacent chunks mutate in-place with zero locks (bounding single-**Tick** moves to ≤32 **Cells**). Keep **Cells** compact (4–8 bytes AoS) backed by a global **Element** property table for cache-friendly swaps; reserve **SoA** arrays and **AVX2** SIMD for uniform sweeps (dirty-rect scanning, empty-space culling, diffusion/temperature) rather than branchy swap rules.
- **GPU Compute Simulation Backend**: Default to a **Margolus 2×2 block-partitioned** neighborhood with shifting offsets (lock-free, strictly mass-conserving, proven by *Sandlab* on WebGPU). Reserve two-pass scatter (**intent + claim/resolve** with `atomicCAS`/`atomicMax`) for variable-distance velocities, as dense falling piles cause heavy warp contention under atomics. Ensure determinism via race-free phase partitioning plus stateless **PCG** hash RNG (`pcg_hash` / `pcg3d`, Jarzynski & Olano 2020 JCGT) keyed by `(x, y, tick, seed)` rather than the legacy Wang hash.
- **Hexagonal vs. Square Lattices**: Store rectangular **Sandbox** grids in flat row-major **`odd-r`** (pointy-top) offset arrays/textures (zero wasted memory, contiguous rows), and use **axial `(q, r)` / cube `(q, r, s)`** coordinates for geometry, distances, and rounding. Pointy-top hexes provide direct horizontal `E`/`W` neighbors for clean water leveling, 60° symmetric sand piles, and higher fluid/gas isotropy (per Frisch–Hasslacher–Pomeau 1986), while pure vertical free fall zig-zags symmetrically between `SW` and `SE` via hash RNG. Scale cleanly from 1×1 px at base zoom to multi-pixel hexes via an analytic per-fragment **`pixel_to_hex_fractional` → `hex_round` → `axial_to_oddr`** display shader, sharing the exact same mapping for brush picking.

Full report with formulas, trade-off tables, and primary-source citations: [falling-sand-algorithms.md](../research/falling-sand-algorithms.md).
