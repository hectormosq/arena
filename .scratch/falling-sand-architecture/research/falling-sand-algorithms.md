# Falling-Sand Cellular Automata Algorithms & Hexagonal Lattices

Research report for [03-research-falling-sand-algorithms.md](../issues/03-research-falling-sand-algorithms.md). Targets ~2M+ **Cells** at 60 **Ticks**/s (16.6 ms budget per **Tick**) across interchangeable CPU and GPU **Simulation Backends**, supporting both square and hexagonal lattices using the project's canonical vocabulary (`Sandbox`, `Element`, `Cell`, `Simulation Backend`, `Tick`).

---

## Executive Summary

| Concern | Recommended Baseline | Primary Alternative | Key Trade-off |
| :--- | :--- | :--- | :--- |
| **Multithreaded CPU** | 64×64 chunks + dirty rects + 4-phase checkerboard scheduling (*Noita* pattern) | Per-chunk double buffering | 4-phase in-place avoids doubling writes and locks; requires bounding single-**Tick** move radius to half a chunk (≤32 cells) |
| **CPU Memory Layout** | Compact 4–8 byte **Cell** struct (AoS) + global **Element** lookup table; SoA side arrays only for uniform fields (e.g., heat) | Pure SoA for every field | Swapping a whole **Cell** favors AoS cache locality; SIMD (AVX2) shines on uniform stencil/scan passes, not branchy sand/water/gas swaps |
| **GPU Compute** | Block-partitioned **Margolus neighborhood** (square: 2×2 shifting by `(1,1)`) with stateless hash RNG | Two-pass scatter (**intent + claim/resolve** via `atomicCAS`/`atomicMax`) | Margolus is lock-free, mass-conserving, and deterministic; scatter handles arbitrary velocities/radii but suffers atomic warp contention in dense piles |
| **GPU Determinism & RNG** | Stateless `pcg_hash` / `pcg3d` keyed by `(x, y, tick, seed)` + deterministic phase schedule | Atomic race-dependent writes | Eliminates Wang-hash statistical flaws and run-to-run divergence at minimal ALU cost |
| **Hexagonal Coordinates** | Store flat **`odd-r`** (pointy-top) in rectangular arrays/textures; use **axial `(q, r)` / cube `(q, r, s)`** for geometry & `pixel_to_hex` | Flat-top **`odd-q`** | Pointy-top gives clean horizontal E/W water leveling and symmetric 60° sandpiles, though pure vertical fall zig-zags SW/SE |
| **Hex Rendering & Scaling** | 1:1 offset pixel buffer at base scale; analytic `pixel_to_hex` + `hex_round` fragment shader when zoomed | Stamped hex sprites / polygon meshes | Per-fragment `hex_round` produces crack-free tessellation at any continuous zoom with zero vertex overhead |

### Scale & Bandwidth Sanity Check (Engineering Estimate)

For a ~2M-**Cell** **Sandbox** (e.g., 1920×1080 = 2,073,600 **Cells**) at **4 bytes/Cell**:
- **Single grid footprint**: ~8.3 MB (fits in modern desktop L3 cache; trivial in GPU VRAM).
- **Double-buffered footprint**: ~16.6 MB.
- **Single full read+write pass at 60 Ticks/s**: ~0.99 GB/s (well below both CPU RAM ~30–80 GB/s and GPU VRAM ~200–1000+ GB/s). Performance is therefore dominated by **branch divergence, random/uncoalesced access, synchronization barriers, atomic contention, and multi-pass amplification**, not raw byte capacity.

---

## 1. Multithreaded CPU Falling-Sand Simulation

### 1.1 Spatial Partitioning: Chunks, Dirty Rectangles & Sleeping

In his GDC 2019 talk *"Exploring the Tech and Design of Noita"* ([GDC Vault 1025695](https://www.gdcvault.com/play/1025695/Exploring-the-Tech-and-Design)), Petri Purho (Nolla Games) describes the **Falling Everything** engine's core CPU optimizations:
- **64×64 pixel chunks**: The world grid is partitioned into fixed 64×64 **Cell** chunks rather than one monolithic scan loop, improving cache locality and giving a thread pool independent work units.
- **Dirty rectangles (active regions)**: Each chunk tracks the tight bounding rectangle of **Cells** that moved or reacted. Static regions (settled sand piles, solid walls, empty sky) skip simulation entirely when their chunk is clean/sleeping.
- **Wake-up propagation**: Any mutation inside a chunk (user brush input, movement, chemical reaction) expands its dirty rect for the next **Tick** and wakes adjacent chunks if the modified **Cell** lies on or crosses a chunk boundary.

For a 2M-**Cell** grid (e.g., 30×17 = 510 chunks at 64×64), typical interactive **Sandboxes** leave large regions empty or settled, so dirty-rect culling commonly reduces per-**Tick** work by an order of magnitude or more.

### 1.2 Race-Free Parallelism: 4-Phase Checkerboard vs. Double Buffering

Because falling-sand swaps mutate both a source **Cell** and a destination **Cell**, naive row-parallel threads corrupt mass (duplicating or deleting **Elements**). Two proven strategies exist:

1. **4-Phase Checkerboard Chunk Stepping (*Noita* pattern)** ([GDC Vault 1025695](https://www.gdcvault.com/play/1025695/Exploring-the-Tech-and-Design)):
   - Partition chunks into 4 non-adjacent groups by parity: `(even x, even y)`, `(odd x, even y)`, `(even x, odd y)`, `(odd x, odd y)`.
   - Run 4 sequential thread-pool dispatches per **Tick** (barrier between phases).
   - **Invariant**: Because active chunks in a phase never touch horizontally, vertically, or diagonally, a **Cell** can move across a chunk border up to **half a chunk width** (32 **Cells** for 64×64 chunks) without colliding with another thread's writes.
   - **Zero locks, zero atomics, in-place mutation** — threads write directly to the single grid buffer.
   - *Order bias mitigation*: Alternate horizontal scan direction (left-to-right vs. right-to-left) per row or **Tick**, and randomize phase/pass order if long-term directional symmetry matters.

2. **Double Buffering vs. In-Place with Visit Stamp**:
   - **In-place + per-Cell clock/stamp**: Used by Max Bittker's *Sandspiel* (Rust + WebAssembly; [github.com/MaxBittker/sandspiel](https://github.com/MaxBittker/sandspiel), [sandspiel.club](https://sandspiel.club/)). Each `Cell` stores a `clock` byte alongside `species`, `ra`, and `rb`; a **Cell** already updated on the current **Tick** is skipped so falling grains do not teleport downward multiple rows in one scan. This keeps memory usage at 1× and preserves intuitive swap semantics, though single-buffer multi-threading still requires spatial isolation (like the 4-phase checkerboard above).
   - **Double buffering (ping-pong)**: Separates read buffer and write buffer per **Tick**. Naturally suits synchronous **gather** rules and GPU compute, where swapping two arbitrary **Cells** in-place across overlapping neighborhoods is unsafe without partitioning. Costs 2× memory and requires care so two **Cells** moving into the same target do not overwrite each other.

### 1.3 Memory Layout: Compact Structs, AoS vs. SoA, and SIMD

- **Compact Cell struct + external Element table**: Classic high-throughput falling-sand engines keep each **Cell** compact (typically 4–8 bytes: e.g., 1–2 bytes **Element** ID, 1 byte **Tick**/clock stamp, 1 byte flags/state, 1–4 bytes color variation or velocity/life). Static material properties (density, state of matter, dispersion rate, base color) live in a tiny global array indexed by **Element** ID, keeping the working set small in L1/L2/L3 cache.
- **AoS vs. SoA**:
  - **AoS (Array of Structures)** — all fields of a **Cell** packed together — is fast when the hot loop reads and *swaps an entire Cell* (moving a sand grain = copying one contiguous 4–8 byte value instead of scattering writes across 4–6 separate arrays).
  - **SoA (Structure of Arrays)** — separate contiguous arrays for `element_id[]`, `temperature[]`, `velocity_x[]`, etc. — maximizes cache-line utilization and vectorization for *uniform sweeps* that only inspect one attribute across many **Cells** (e.g., thermal diffusion, dirty-rect scanning, empty-row skipping, rendering palette lookup).
  - *Practical hybrid*: Pack core simulation state (`element_id`, `clock`, `flags`, `color_seed`) into a single 32-bit or 64-bit **Cell** word (AoS) for zero-overhead atomic/scalar swaps, and store optional continuous fields (temperature, pressure, velocity) as separate SoA arrays if added later.
- **SIMD Applicability (AVX2)**:
  - On uniform stencil automata without divergent branching, SIMD gives dramatic speedups: Daniel Lemire benchmarked an AVX2 (32-byte register, 8 bits/cell) implementation of Conway's Game of Life on a 10,000×10,000 grid, cutting iteration time from **0.5 s scalar to 0.02 s (~25× faster)**, noting x64 memory-load throughput (typically two loads/cycle) as the bottleneck (Daniel Lemire, blog post on Game of Life AVX2, `lemire.me`).
  - For classic falling-sand **Elements** (sand, water, gas), conditional branching (`if below empty swap; else if diag_left ...`) and variable-distance horizontal liquid dispersion degrade lane utilization in pure SIMD swap loops.
  - **Where SIMD *does* pay off on CPU**: (a) scanning chunk occupancy / dirty rects (32 bytes at a time via `_mm256_cmpeq_epi8`), (b) uniform diffusion/temperature/decay passes, and (c) color-table packing when uploading the **Cell** grid to a display texture.

---

## 2. GPU Compute Falling-Sand Simulation

GPU execution reverses the CPU trade-off: millions of lightweight threads run in lockstep (warps/wavefronts of 32/64 threads), making global locks fatal and irregular branching costly, while raw memory bandwidth and ALU throughput are abundant.

### 2.1 Margolus Neighborhood (Block Cellular Automata)

Introduced by Tommaso Toffoli and Norman Margolus in *Cellular Automata Machines: A New Environment for Modeling* (MIT Press, 1987; see overview at [Margolus neighborhood](https://en.wikipedia.org/wiki/Margolus_neighborhood) and [cell-auto.com](https://cell-auto.com/)):
- **Partitioning**: Divide the 2D grid into **non-overlapping 2×2 blocks** (each GPU thread owns 1 block of 4 **Cells**).
- **Phase shifting**: Alternate block alignment diagonally by `(1, 1)` on even vs. odd **Ticks** (or sub-steps) so **Cells** cross block boundaries over time.
- **Properties for GPU falling sand**:
  - **Zero race conditions, zero atomics, zero locks**: No two threads read or write the same **Cell** within a phase.
  - **Strict mass conservation by construction**: Transition rules only permute/react the 4 **Cells** inside a closed block; grains can never duplicate or vanish from movement bugs.
  - **Production proof point**: *Sandlab* ([sandlab.app](https://sandlab.app/)) runs 720,000 **Cells** (1200×600) in real time using WebGPU compute shaders over Margolus 2×2 blocks with shifting phase offsets.
- **Limitations & mitigations**:
  - *Block-alignment artifacts*: Fixed diagonal phase shifts can cause slight zig-zag wobble during free fall or bias liquid flow. Mitigate by cycling through 4 offsets `(0,0), (1,1), (1,0), (0,1)` or adding hash-driven stochastic choices inside the block (e.g., flipping horizontal check order).
  - *Speed limit*: A single Margolus pass moves a **Cell** at most 1 **Cell** per axis. Faster vertical fall or wider horizontal water leveling requires multiple sub-steps per **Tick** (each sub-step is very cheap and bandwidth-friendly when the entire grid fits in L2/VRAM).
  - *Memory coalescing*: Each thread reads a 2×2 tile; workgroups (e.g., `16×16` threads covering `32×32` **Cells**) achieve clean coalesced access via texture/buffer locality or shared memory staging.

### 2.2 Multi-Pass Checkerboard Gather vs. Scatter

Beyond 2×2 Margolus blocks, GPU falling-sand **Simulation Backends** generally follow one of two paradigms:

| Paradigm | Thread Ownership | Write Conflicts | Mass Conservation | Best Use Case |
| :--- | :--- | :--- | :--- | :--- |
| **Margolus Block** | 1 thread per non-overlapping 2×2 block | None (closed blocks) | Guaranteed by rule | General sand, water, gas at high density |
| **Checkerboard Gather** | 1 thread per destination **Cell** (or phase) | None (each writes only self) | Hard for swaps unless paired with symmetric phase rules | Pure CA reactions (fire spread, diffusion, cellular growth) |
| **Two-Pass Scatter (Intent + Claim/Resolve)** | 1 thread per source **Cell** | Yes — multiple sources target one empty **Cell** | Guaranteed *if* swap/acknowledge pass is exact | Arbitrary multi-cell velocities, falling with acceleration, custom liquid dispersion |

### 2.3 Atomic Contention & Race-Free Swap Patterns

In a **scatter / intent-claim-resolve** GPU pipeline (for cases where Margolus 1-cell steps are too restrictive):
1. **Pass 1 (Intent / Claim)**: Each moving **Cell** picks a target coordinate and executes `atomicCAS` (compare-and-swap expecting `EMPTY`) or `atomicMax`/`atomicMin` encoding `(priority | source_index)` into an `intent` buffer for the target.
2. **Pass 2 (Resolve / Commit)**: Only the single winning source swaps with the destination (or exchanges **Elements** if swapping sand into water / water into gas). Losers stay put (or retry in an alternate direction on the next pass).

**Performance cost of atomics**:
- Under sparse activity, GPU atomics are cheap.
- Under **dense falling piles or wide water basins**, dozens of threads within the same warp contend for adjacent target **Cells** in global memory, causing hardware serialization and warp stalls.
- Furthermore, a naive `atomicCAS` loop cannot atomically swap *two* arbitrary **Cells** (e.g., sand sinking through water) without an extra reservation/commit pass or block partitioning.
- **Practical takeaway**: Use **Margolus / block-partitioned checkerboard** as the default GPU **Simulation Backend** for sand, water, and gas, and only introduce atomic claim/resolve if you later need variable-distance ballistic motion or multi-cell-per-pass jumps.

### 2.4 Determinism & Stateless Hash-Based RNG

- **Race-dependent non-determinism**: Atomic execution order across GPU thread blocks is hardware-scheduled and non-deterministic. Two runs with identical initial state diverge rapidly when winners are decided by "first atomic wins" (e.g., `atomicCAS` racing without a deterministic priority key).
- **Deterministic design**: Combine **race-free partitioning** (Margolus / checkerboard phases, or `atomicMax` with a deterministic priority key) with a **stateless integer hash RNG** keyed purely by `(x, y, tick, seed)` (or `(block_x, block_y, sub_step, seed)`).
- **Hash function selection**: In *"Hash Functions for GPU Rendering"* (*JCGT* Vol. 9, No. 3, 2020; [jcgt.org/published/0009/03/02/](https://jcgt.org/published/0009/03/02/)), Mark Jarzynski and Marc Olano benchmarked GPU hash functions against TestU01 (*BigCrush*) and shader execution time (see also Nathan Reed's analysis, [reedbeta.com/blog/hash-functions-for-gpu-rendering/](https://www.reedbeta.com/blog/hash-functions-for-gpu-rendering/)):
  - The legacy **Wang hash** fails statistical quality tests and falls far off the Pareto frontier.
  - **PCG-family hashes** sit on the Pareto frontier of speed vs. statistical randomness. The paper specifically introduces **`pcg3d`** and **`pcg4d`** for native multi-dimensional coordinates `(x, y, tick)` / `(x, y, tick, seed)` without chaining 1D hashes poorly.

```hlsl
// 1D PCG hash (Jarzynski & Olano 2020 / Reed 2021)
uint pcg_hash(uint input) {
    uint state = input * 747796405u + 2891336453u;
    uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

// 3D PCG hash for stateless (x, y, tick) randomness (Jarzynski & Olano 2020)
uint3 pcg3d(uint3 v) {
    v = v * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v ^= v >> 16u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    return v;
}
```

**Performance cost**: A handful of 32-bit integer multiplies/shifts/xors per **Cell** or block (completely hidden behind memory latency on modern GPUs) — effectively free compared to reading/writing the **Cell** grid.

---

## 3. Hexagonal Lattices vs. Square Lattices

The canonical primary reference for hexagonal coordinate systems, conversions, storage, and geometry is Amit Patel's *Hexagonal Grids* ([redblobgames.com/grids/hexagons/](https://www.redblobgames.com/grids/hexagons/)).

### 3.1 Coordinate Systems & Flat Memory Mapping

| System | Axes | Primary Use | Trade-off |
| :--- | :--- | :--- | :--- |
| **Cube** | `(q, r, s)` with `q + r + s = 0` | Distance, rounding (`hex_round`), rotation, symmetry | Easiest math (`dist = (|Δq| + |Δr| + |Δs|) / 2`); stores 1 redundant axis |
| **Axial** | `(q, r)` (`s = -q - r`) | Compact math, shaders, analytical transforms | Same simplicity as cube without storing `s` |
| **Offset** (`odd-r` / `even-r`, `odd-q` / `even-q`) | `(col, row)` | Flat 2D array & GPU texture storage for rectangular **Sandboxes** | Zero wasted memory; neighbor deltas depend on parity (`row & 1` or `col & 1`) |

**Orientation conventions**:
- **Pointy-top**: `odd-r` (odd rows shifted right by +½ hex) or `even-r` (even rows shifted right).
- **Flat-top**: `odd-q` (odd columns shifted down by +½ hex) or `even-q` (even columns shifted down).

**Storage mapping for rectangular viewports**:
- Store **`odd-r`** directly in a standard row-major 1D buffer (`index = row * width + col`) or 2D GPU texture (`width × height`). Every **Cell** slot is utilized, row reads are contiguous for cache lines and GPU warps, and 64×64 chunking works identically on buffer coordinates.
- Compact rhombus or hexagon-shaped axial arrays (`array[r][q - max(0, N - r)]`) waste corners or add variable row lengths, making them worse fits for rectangular Windows viewports.

**Axial ↔ `odd-r` conversion** ([Red Blob Games](https://www.redblobgames.com/grids/hexagons/)):
```c
// axial (q, r) -> odd-r offset (col, row)
col = q + (r - (r & 1)) / 2;
row = r;

// odd-r offset (col, row) -> axial (q, r)
q = col - (row - (row & 1)) / 2;
r = row;
```

**Parity-dependent 6-neighbor offsets in `odd-r` (pointy-top, +y down)**:
- **Even row** (`row & 1 == 0`): `E (+1, 0)`, `W (-1, 0)`, `NE (0, -1)`, `NW (-1, -1)`, `SE (0, +1)`, `SW (-1, +1)`.
- **Odd row** (`row & 1 == 1`): `E (+1, 0)`, `W (-1, 0)`, `NE (+1, -1)`, `NW (0, -1)`, `SE (+1, +1)`, `SW (0, +1)`.

### 3.2 Physics Behavior: 6-Neighbor Hex vs. 8-Neighbor Square

The choice between **pointy-top** and **flat-top** fundamentally changes how gravity, sand piles, water leveling, and gas diffusion behave:

| Property | Square (8-neighbor Moore) | Hex: Pointy-Top (`odd-r`) | Hex: Flat-Top (`odd-q`) |
| :--- | :--- | :--- | :--- |
| **Neighbor distance** | Non-uniform (`1` orthogonal, `√2` diagonal) | Uniform (all 6 centers equidistant) | Uniform (all 6 centers equidistant) |
| **Direct vertical neighbor (gravity)?** | Yes (S) | **No** (downward are SW and SE at ±60° from horizontal) | Yes (S) |
| **Direct horizontal neighbors (water leveling)?** | Yes (E, W) | **Yes** (E, W — clean flat surfaces!) | **No** (lateral are NE/SE and NW/SW zig-zags) |
| **Natural sand angle of repose** | ~**45°** (`tan⁻¹(1/1)`) | ~**60°** (`tan⁻¹(√3/1)`, slope `1.5s / (√3/2·s)`) | ~**30°** (`tan⁻¹(1/√3)`, slope `(√3/2·s) / 1.5s`) |
| **Free-fall motion** | Straight vertical column | Random zig-zag SW/SE (symmetric if hash-driven) | Straight vertical column |
| **Water / Gas isotropy** | Anisotropic (4-fold symmetry; diamond/square artifacts) | Higher isotropy (6-fold symmetry) | Higher isotropy (6-fold symmetry) |

**Theoretical foundation for fluid/gas isotropy**: In their landmark paper *"Lattice-Gas Automata for the Navier-Stokes Equation"* (*Physical Review Letters*, Vol. 56, No. 14, pp. 1505–1508, April 1986; [doi:10.1103/PhysRevLett.56.1505](https://doi.org/10.1103/PhysRevLett.56.1505)), Frisch, Hasslacher, and Pomeau proved that the earlier square-lattice gas (HPP, 1973) lacked sufficient rotational symmetry to eliminate spurious directional tensor invariants, whereas a **hexagonal (6-fold symmetric) lattice** recovers isotropic incompressible Navier-Stokes behavior in the macroscopic limit. Even in simpler falling-sand **Elements** (water, gas), 6 equidistant neighbors eliminate the `1` vs. `√2` diagonal step distortion present in 8-neighbor square grids.

**Practical recommendation on hex orientation**:
- **Pointy-top (`odd-r`)** is generally preferred for a falling-sand **Sandbox** because:
  1. Row-major memory layout is intuitive and keeps horizontal rows flat.
  2. Water can level directly along horizontal `E`/`W` neighbors without zig-zagging.
  3. Sand naturally stacks into close-packed 60° triangular mounds (matching real 2D hexagonal close-packing of spheres), which can be softened downward toward ~35–45° using a probabilistic slide/roll rule.
  4. The lack of a straight-down neighbor gives a subtle natural scatter on falling sand streams; for determinism, always pick `SW` vs. `SE` first using the stateless hash RNG keyed by `(col, row, tick, seed)`.

**Race-free parallel updates on a hex grid**:
- **GPU**: A hexagonal lattice is **3-colorable** (every cell has no neighbor of the same color), enabling **3-phase race-free updates** where each phase updates all **Cells** of one color independently without atomics. Alternatively, **block-partitioned schemes** (triangular/3-cell or 2×2-in-offset-space blocks with shifting phases) or *Noita*-style **4-phase chunk stepping** on the underlying `odd-r` rectangular buffer keep cross-backend architecture unified between square and hex modes.
  - Note: in `odd-r` offset coordinates, a **2×2 block** does not contain symmetric diagonals identically across even/odd rows, so **2×2 pairs / 3-phase color passes** or **2×2+1 staggered blocks** (or chunk-level 4-phase checkerboard on CPU) should be explicitly verified with a mass-conservation unit test.

### 3.3 Pixel-to-Hex Mapping & Multi-Pixel Hexagonal Scaling

From *Red Blob Games* ([redblobgames.com/grids/hexagons/](https://www.redblobgames.com/grids/hexagons/)), with hexagon outer radius `size` (center to corner):

- **Pointy-top dimensions & spacing**:
  - `width = √3 · size`, `height = 2 · size`
  - Horizontal center spacing: `horiz = √3 · size`
  - Vertical center spacing: `vert = 1.5 · size`
- **Forward (`hex_to_pixel`, axial `(q, r)` → screen `(x, y)`)**:
  ```c
  x = size * (sqrt(3.0) * q + (sqrt(3.0) / 2.0) * r);
  y = size * (1.5 * r);
  ```
- **Inverse (`pixel_to_hex_fractional`, screen `(x, y)` → fractional axial `(q, r)`)**:
  ```c
  q = ((sqrt(3.0) / 3.0) * x - (1.0 / 3.0) * y) / size;
  r = ((2.0 / 3.0) * y) / size;
  s = -q - r;
  ```
- **Cube rounding (`hex_round`)** — snaps any fractional `(q, r, s)` to the exact enclosing integer hexagon, guaranteeing **zero gaps or overlapping cracks**:
  ```c
  int rq = round(q), rr = round(r), rs = round(s);
  float q_diff = abs(rq - q), r_diff = abs(rr - r), s_diff = abs(rs - s);
  if (q_diff > r_diff && q_diff > s_diff) rq = -rr - rs;
  else if (r_diff > s_diff)               rr = -rq - rs;
  else                                    rs = -rq - rr;
  ```

**Scaling from 1×1 px base unit to multi-pixel hexagonal footprints**:
1. **Base scale (`1 Cell ≈ 1×1 px`)**:
   - At 1:1 pixel zoom, individual pixels cannot represent 60° diagonal edges, so each `odd-r` **Cell** maps directly to 1 screen pixel (either unshifted 1:1 rectangular sampling, or visually acceptable staggered pixels). Note that treating `horiz = vert = 1 px` compresses the true regular-hex aspect ratio (`√3 : 1.5 ≈ 1.1547 : 1`) horizontally by ~13.4%; if exact geometric isotropy matters when zooming, either track a physical aspect factor (`size_x = size_y`) at zoomed scales or accept the minor ratio shift at 1:1.
2. **Zoomed / multi-pixel scale (`scale > 1`, e.g., 4–32 px per hex)**:
   - Draw a fullscreen quad whose **display shader** converts each output pixel coordinate `(px, py)` into fractional axial `(q, r)` using `pixel_to_hex_fractional` (scaled by camera zoom and pan), snaps via `hex_round`, converts `(rq, rr)` to **`odd-r`** `(col, row)`, and fetches the **Cell** color from the texture/buffer.
   - **Why analytic fragment lookup beats polygon meshes / hex sprites**: Works at any continuous zoom level (integer or fractional), keeps constant O(viewport pixels) cost, eliminates seam cracks and overdraw, and lets you optionally draw crisp hex borders/anti-aliasing directly from the fractional residual `hex_center - p` inside the same shader.
3. **Mouse / brush picking**: Use the exact same `pixel_to_hex_fractional → hex_round → axial_to_oddr` function on the CPU so painting **Elements** aligns pixel-perfectly with the rendered hexes at every zoom level.

---

## 4. Implications for Arena's Architecture

1. **Unified grid buffer across square & hex**: Store both lattice modes in a flat rectangular row-major buffer / GPU texture (`odd-r` for pointy-top hex). This lets chunking, dirty rects, memory budgeting, and texture uploads remain largely shared between square and hex modes.
2. **Minimal 32-bit or 64-bit Cell encoding**: Start with a compact AoS **Cell** word (e.g., 1 byte `element_id`, 1 byte `clock`/`flags`, 2 bytes `color_seed`/`state` = 4 bytes/Cell), indexing static properties from a small **Element** table. Add SoA side buffers only when introducing continuous scalar fields (temperature, pressure).
3. **Recommended Simulation Backends**:
   - **CPU backend**: 64×64 chunks + dirty rects + 4-phase checkerboard scheduling (with in-place swaps bounded to ≤32 cells/step and alternating row scan direction).
   - **GPU backend**: Square **Margolus 2×2** compute shader with cycling phase offsets + stateless `pcg3d` RNG for determinism and strict mass conservation. For GPU hex mode, test **3-coloring (3-phase gather/swap on `odd-r`)** or **offset-block partitioning** with an automated mass-conservation check (total counts of sand, water, gas must remain invariant across 10,000 **Ticks**).
4. **Zoom-aware hex presentation**: Use 1:1 offset mapping at base scale and analytic `pixel_to_hex` + `hex_round` fragment shader when zoomed in, sharing the exact same transform for brush input picking.

---

## Sources

- Petri Purho (Nolla Games), *"Exploring the Tech and Design of Noita"*, GDC 2019 — [gdcvault.com/play/1025695/Exploring-the-Tech-and-Design](https://www.gdcvault.com/play/1025695/Exploring-the-Tech-and-Design)
- Max Bittker, *Sandspiel* source code (Rust/Wasm/WebGL) — [github.com/MaxBittker/sandspiel](https://github.com/MaxBittker/sandspiel), [sandspiel.club](https://sandspiel.club/)
- Tommaso Toffoli & Norman Margolus, *Cellular Automata Machines: A New Environment for Modeling* (MIT Press, 1987); see also [Margolus neighborhood (Wikipedia)](https://en.wikipedia.org/wiki/Margolus_neighborhood) and [cell-auto.com](https://cell-auto.com/)
- Piousangel, *Sandlab* (WebGPU Margolus compute falling-sand sandbox) — [sandlab.app](https://sandlab.app/)
- Mark Jarzynski & Marc Olano, *"Hash Functions for GPU Rendering"*, *Journal of Computer Graphics Techniques* (JCGT), Vol. 9, No. 3, 2020 — [jcgt.org/published/0009/03/02/](https://jcgt.org/published/0009/03/02/)
- Nathan Reed, *"Hash Functions for GPU Rendering"*, 2021 — [reedbeta.com/blog/hash-functions-for-gpu-rendering/](https://www.reedbeta.com/blog/hash-functions-for-gpu-rendering/)
- Daniel Lemire, AVX2 SIMD Game of Life benchmark (`lemire.me`) — 32-byte AVX2 intrinsics on 10,000×10,000 8-bit grid (~25× speedup, 0.5 s → 0.02 s).
- Uriel Frisch, Brosl Hasslacher & Yves Pomeau, *"Lattice-Gas Automata for the Navier-Stokes Equation"*, *Physical Review Letters*, Vol. 56, No. 14, pp. 1505–1508 (April 7, 1986) — [doi.org/10.1103/PhysRevLett.56.1505](https://doi.org/10.1103/PhysRevLett.56.1505)
- Amit Patel, *Hexagonal Grids*, Red Blob Games — [redblobgames.com/grids/hexagons/](https://www.redblobgames.com/grids/hexagons/)
