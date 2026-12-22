# Design Configurable CPU, GPU, and Hybrid Execution Architecture

Type: grilling
Status: resolved
Blocked by: 02, 04, 06

## Question

Building on [Evaluate Windows GPU Compute APIs](./02-research-gpu-compute-apis.md), [Choose Language, Platform, and GPU API](./04-choose-language-and-platform.md), and [Design Simulation Model, Initial Elements, and Determinism Policy](./06-simulation-model-and-determinism.md), what should the **Simulation Backend** abstraction and runtime configuration surface look like so the user can genuinely leverage, switch between, and benchmark **CPU**, **GPU**, and **hybrid** execution modes?

Specifically resolve:
- Contract between the simulation host/loop and a **Simulation Backend** (lifecycle, `step(tick)` with a fixed timestep (no `dt`, per ADR-0003), **Commands** applied at **Tick** start, state upload/download/reset, render texture handoff).
- What **hybrid mode** actually means (any split must stay bit-identical to a single-backend run, per [ADR-0003](../../../docs/adr/0003-one-canonical-margolus-model-with-strict-determinism.md)) in the initial architecture (e.g., spatial chunk split between CPU and GPU, CPU handles active sparse regions while GPU handles dense fields, or CPU simulates **Cells** while GPU renders/post-processes) and what cost/benefit justifies it for learning.
- Runtime-configurable knobs exposed to the user (backend selector, CPU thread count, chunk/workgroup size, simulation resolution/unit scale, target tickrate, pause/step-one-tick).
- Telemetry & observability metrics required to compare CPU vs. GPU vs. hybrid fairly (tick time, upload/readback time, render time, active cells/chunks, cells-per-millisecond, frame pacing).
- State handoff behavior when switching backends at runtime (seamless state copy vs. reset); strict determinism makes a seamless copy verifiable by checksum.

## Answer

Decided and recorded in [ADR-0004: Backends own the live state behind a non-blocking contract, with one shared Renderer and a banded hybrid](../../../docs/adr/0004-backend-owns-state-shared-renderer-banded-hybrid.md).

- **Ownership:** The backend owns the live **Cells** (RAM or VRAM). The host reaches them only through `snapshot()` and `restore()`, between **Ticks**.
- **Contract:** `step(tick, commands)` queues work without waiting; at most K **Ticks** in flight (default 2). `snapshot()`, `checksum()`, and the frame source wait only on the fence they need. The CPU backend may meet the contract synchronously.
- **Rendering:** One shared D3D12 **Renderer**. The GPU backend hands over its buffer without a copy; the CPU backend uploads through an `UPLOAD` ring (whole grid or dirty chunks).
- **Hybrid:** Fixed bands (CPU top, GPU rest), split ratio adjustable at runtime. After every **Sub-step**, the 2 boundary rows are exchanged, aligned to 2×2 blocks. A first-class backend in the MVP. Ghost zones come later; a dynamic activity-based split is out of the MVP.
- **Loop:** Fixed-step accumulator, at most M = 4 **Ticks** per frame, extra delay dropped (slow motion). Pause, step-one-**Tick**, and an unbounded benchmark mode.
- **Commands:** One shared **Lattice**-aware function turns each **Command** into a sorted list of **Cell** writes. Backends only apply it; the hybrid routes each write by band. New `shade` comes from `pcg4d`.
- **Snapshot and checksum:** **Cells**, **Tick**, `global_substep`, seed, **World** configuration, and an **Element** table hash; the **Command** log is kept apart. xxh3-64 checksum computed only on the CPU from a **Snapshot**. The Verify mode takes one every N **Ticks**.
- **Switching:** Seamless **Snapshot** and restore at a **Tick** boundary, checked by checksum; a mismatch is reported in the HUD and the log without stopping. Reset is a separate action.
- **Knobs:** Fixed per **World** (they change results): **Lattice**, **Cell Size**, dimensions, seed, **Sub-steps**. Runtime between **Ticks** (performance only): backend, threads, split ratio, **Tick** rate, chunk size, sleeping, workgroup size, K, unbounded mode, Verify.
- **Telemetry:** One fixed-schema record per **Tick** in a ring of the last N. Official metric: wall time per **Tick**. Breakdown from D3D12 timestamp queries and Tracy. Each record also has active and sleeping chunks, **Cells** per ms (all and active), frame pacing, dropped **Ticks**, and in-flight queue depth.
- **Failure:** Backends declare their capabilities at startup, and the selector disables an unsupported one with the reason. After a GPU device removal (DRED report in the log), the host falls back to the CPU from the latest **Snapshot** and replays the **Command** log exactly.
- **Domain vocabulary:** Added **Renderer** and **Snapshot** to `GLOSSARY.md`, and updated **Simulation Backend**.
