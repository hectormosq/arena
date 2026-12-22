# Falling-Sand Architecture Map

<!-- Label: wayfinder:map -->

> **Archived.** This map now lives at [hectormosq/arena#12](https://github.com/hectormosq/arena/issues/12), with tickets 01–11 as GitHub issues #1–#11. This file and `issues/` are read-only history.

## Destination

Produce an implementation-ready architectural specification and core ADRs for a Windows-native falling-sand physics sandbox (sand, water, gas; ~1920×1080 = ~2M cells at 60 FPS) with runtime-configurable CPU, GPU, and hybrid execution backends, clean decoupled architecture reusable across future sandboxes, and a settled design for hexagonal vs. square cell geometry and logical unit scaling.

## Notes

- **Domain**: Interactive **Sandbox** physics inspired by *Falling Sand*, built as the first of several learning-focused sandboxes exploring physics, memory, resource management, and software architecture.
- **Target platform**: Windows desktop native (user is open to installing a new native toolchain; current `PATH` has `node`, `npm`, `python` 3.9, `dotnet`, and `git`).
- **User background**: Experienced in JavaScript/TypeScript, intentionally open to selecting the best language/stack and understanding the trade-offs.
- **Performance reference**: ~1920×1080 (~2M **Cells** at 1 px = 1 unit) at 60 FPS, with determinism explicitly evaluated as a design criterion.
- **Documentation language**: English for all repo artifacts (`map.md`, tickets, `GLOSSARY.md`, ADRs, research notes). User conversation happens primarily in Spanish.
- **Domain & skills**: Consult `GLOSSARY.md` (and `docs/adr/` once created). For grilling tickets, use both `grilling` and `domain-modeling`; for research tickets, use `research`; for visual/feel questions, use `prototype`.
- **Tracker & research storage**: Local markdown tracker under `.scratch/falling-sand-architecture/` (see `docs/agents/issue-tracker.md`). Because git is not yet initialized in this repo, research findings are saved directly under `.scratch/falling-sand-architecture/research/<slug>.md` and linked from their tickets instead of a `research/<name>` branch.
- **Plan, don't build**: This map resolves decisions and produces documentation/ADRs; throwaway prototypes are allowed only when needed to validate a decision.

## Decisions so far

<!-- One line per resolved ticket: - [<closed ticket title>](link): <one-line gist> -->

- [Evaluate Low-Level Windows Stacks](./issues/01-research-low-level-stacks.md): Rust (`wgpu`/`rayon` or native) gives the best balance of safety, modularity, and learning value; C++23 + SDL3/D3D12 gives the deepest raw Windows graphics control; .NET 10 LTS offers the gentlest syntax from JS/TS; Zig 0.17.1 remains pre-1.0 with ecosystem churn. See [low-level-stacks.md](./research/low-level-stacks.md).
- [Evaluate Windows GPU Compute APIs](./issues/02-research-gpu-compute-apis.md): Direct3D 12 (Agility SDK, Enhanced Barriers, HLSL SM 6.6+/DXC, PIX) maximizes low-level learning transparency, multi-queue async compute, and Windows debugging; Vulkan 1.3 is the cross-OS runner-up; `wgpu`/WebGPU reduces boilerplate but hides barriers/heaps behind a single queue and lacks native RenderDoc capture. See [gpu-compute-apis.md](./research/gpu-compute-apis.md).
- [Research Falling-Sand Algorithms and Hexagonal Lattices](./issues/03-research-falling-sand-algorithms.md): 2M 4 B Cells (~8.3 MB/grid) are bottlenecked by branching, sync barriers, and contention, not bandwidth; recommends 64×64 chunks + 4-phase checkerboard on CPU, Margolus 2×2 + stateless `pcg_hash`/`pcg3d` on GPU, and `odd-r` storage with axial math + analytic fragment-shader scaling for pointy-top hex grids. See [falling-sand-algorithms.md](./research/falling-sand-algorithms.md).
- [Choose Language, Platform, and GPU API](./issues/04-choose-language-and-platform.md): Rust (`windows-rs`, Cargo workspaces, `rust-lld.exe`) + Direct3D 12 (Agility SDK, Enhanced Barriers, async queues) + HLSL SM 6.6+/DXC, `winit`/`glam`/`rayon`, diagnosed with PIX, GBV/DRED, RenderDoc, and Tracy. See [ADR-0001](../../docs/adr/0001-platform-language-and-gpu-api.md).
- [Decide Cell Geometry and Hexagonal Unit Scaling](./issues/05-cell-geometry-and-hexagonal-scaling.md): **Lattice** (square default, or hex `odd-r`) and integer **Cell Size** (1–32 px) fixed per **World** at creation; both **Lattices** share a `W/N × H/N` grid (hex drawn ~15% tall); **Zoom** is purely visual. See [ADR-0002](../../docs/adr/0002-lattice-and-cell-size-fixed-per-world.md).
- [Design Simulation Model, Initial Elements, and Determinism Policy](./issues/06-simulation-model-and-determinism.md): Strict CPU == GPU determinism through one canonical Margolus 2×2 model on every backend (integer rules, `pcg4d` keyed by block and **Sub-step**, **Commands** at **Tick** start, fixed **Tick** rate); a density-swap rule (gas < empty < water < sand, plus **Wall**) driven by four **Archetypes**; a 32-bit **Cell** with no clock bit; sleeping that never changes results. See [ADR-0003](../../docs/adr/0003-one-canonical-margolus-model-with-strict-determinism.md).
- [Design Configurable CPU, GPU, and Hybrid Execution Architecture](./issues/07-configurable-compute-backend-architecture.md): Backends own live state behind a non-blocking `step` (K **Ticks** in flight) and `snapshot`/`restore`; one shared D3D12 **Renderer**; hybrid = fixed CPU/GPU bands exchanging boundary rows every **Sub-step**; result-changing knobs fixed per **World**, performance knobs hot; seamless checksum-verified switching; wall time per **Tick** as the official metric. See [ADR-0004](../../docs/adr/0004-backend-owns-state-shared-renderer-banded-hybrid.md).
- [Define Clean Architecture, Module Boundaries, and Design Patterns](./issues/08-clean-architecture-and-design-patterns.md): Downward-only Cargo workspace around a pure `sim-core` (holds the `SimulationBackend` trait and the `const` **Element** table); foundation crates `platform`/`gpu`/`runtime` never depend on simulation types; `Box<dyn>` backend adapters, a headless `session` orchestrator, and `app` as the only composition root; `unsafe` only in `gpu`; `tracing` logging; TOML settings; `elements.hlsli` generated from Rust plus a CPU-vs-GPU differential test. See [ADR-0005](../../docs/adr/0005-layered-workspace-around-pure-sim-core.md).
- [Prototype Element Rules on Square and Hex Lattices](./issues/09-prototype-element-rules-on-lattices.md): The 4-offset cycle cancels stateless lateral swaps, so fluids keep a **Flow Direction** in `state` bits 0–1 (amends ADR-0003); leveling is ~linear in width (~86 s for 1024 **Cells**); hex piles ~63° accepted without softening; tuning defaults and a sample condensation **Transition** validated. See [ADR-0003](../../docs/adr/0003-one-canonical-margolus-model-with-strict-determinism.md).

## Not yet specified

- **Memory, resource management, and shader workflow**: Concrete buffer allocation strategies (staging pools, ring buffers, double buffers, pinned memory, VRAM budgets), resource lifetime ownership, and shader compilation/hot-reload workflow on Windows, including the hybrid band-exchange staging rings and the deferred ghost-zone optimization (ADR-0004).
- **Interaction tools, HUD, and profiling UI**: Brush shapes (square, circle, hex), element palette, runtime backend switcher, live CPU/GPU telemetry and profiler graphs, and UI toolkit selection.
- **Verification, benchmarking, and cross-backend validation**: Automated invariants (element conservation, boundary safety), determinism checksums, headless benchmark harness, and visual verification workflow.
- **Final spec, repository layout, and toolchain setup**: Consolidating closed decisions into `.scratch/falling-sand-architecture/spec.md`, defining the initial folder/module layout, and producing the Windows toolchain installation checklist (`task` ticket).
- **Snapshot persistence**: Saving and loading **Snapshots** (plus the **Command** log) to disk, including file format and versioning against the **Element** table hash (deferred by ADR-0005).

## Out of scope

- **Gameplay mechanics**: Objectives, levels, scoring, win/lose conditions, combat, AI, narrative, or progression — this effort covers a pure physical **Sandbox**.
- **Non-Windows platforms as MVP requirements**: Web/WASM, macOS, Linux, and mobile are excluded as day-one requirements (portability is noted as a trade-off during evaluation, not engineered upfront).
- **Continuous physics extensions in MVP**: Navier–Stokes velocity/pressure fields, thermodynamics, phase changes, chemical reactions, and rigid-body coupling are excluded from the first sandbox (only architectural extensibility is checked).
- **Momentum, friction, and phase changes in MVP** (confirmed after [Prototype Element Rules on Square and Hex Lattices](./issues/09-prototype-element-rules-on-lattices.md)): per-**Cell** velocity/momentum (waves when pouring), powder friction and gradual settling of piles, precipitation and other **Transitions**, temperature (e.g. evaporating mercury), and pressure fields move to a later phase; the user wants them, but not in the first sandbox.
- **Full black-box game engines**: Unity, Unreal, and Godot are excluded as primary implementation platforms (mentioned only as a brief comparative baseline).
- **Full game implementation**: Building the actual production sandbox lies past this map's destination; this effort stops at decisions, ADRs, and an implementation-ready spec.
