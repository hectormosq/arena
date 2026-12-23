# Layer the Cargo workspace around a pure `sim-core`, with foundation crates that never depend on simulation types

The codebase is a Cargo workspace of small crates whose dependencies point only downward. `sim-core` is pure: it holds the **Cell** layout, the `const` **Element** table, the **Archetypes**, the reference Margolus rule, `pcg4d`, **Command** rasterization, the **Snapshot**, the checksum, and the `SimulationBackend` trait. It has no I/O, no `windows-rs`, and no dependency on any other crate in the workspace. Three foundation crates are meant to be reused by future sandboxes, and they never import a simulation type: `platform` (`winit` window and input), `gpu` (the D3D12 device, queues, rings, PSOs, and DXC), and `runtime` (fixed-step loop, telemetry ring, logging). The adapters are `backend-cpu`, `backend-gpu`, and `backend-hybrid`. They sit beside `renderer` and `ui`, above them is `session` (the headless orchestrator), and at the top is `app`, the only composition root. We chose this so that the simulation can be tested without a GPU or a window, so that the reuse boundary is enforced by the compiler instead of by convention, and so that the effort does not turn into building a generic engine.

```
app ─┬─ ui
     ├─ session ──────────── sim-core, runtime
     ├─ renderer ─────────── gpu, sim-core
     ├─ backend-hybrid ───── backend-cpu, backend-gpu
     │    backend-cpu ────── sim-core (+ rayon)
     │    backend-gpu ────── gpu, sim-core (HLSL, build.rs)
     └─ platform, gpu, runtime   ← foundation: never depend on sim-core
```

## Considered Options

- **A single crate with modules:** Quicker to start, but nothing stops the window, D3D12, and simulation code from depending on each other, and the reusable foundation would have to be dug out later.
- **A generic engine up front (ECS, plugins, scene graph):** Rejected. There is only one sandbox, so any abstraction it introduced would be a guess, and it would hide the memory and synchronization costs that this project is meant to teach.
- **Keeping the orchestrator in `app`:** Rejected in favor of `session`, so that the headless benchmark harness and the backend-switching tests run the same orchestrator as the real app.

## Consequences

- **Backend dispatch:** The app uses `Box<dyn SimulationBackend>`. The trait (the port) lives in `sim-core`, and each `backend-*` crate is an adapter. The vtable is called once per **Tick**, which costs nothing measurable, and a new backend (Vulkan, for example) does not change the host.
- **Patterns adopted:** Port/Adapter. Data-oriented flat `u32` grids. A **Command** queue stamped with the **Tick** it applies to. A fixed-step accumulator. A closed `match` on the **Archetype** instead of per-**Element** virtual dispatch. The grid is updated in place, because Margolus blocks are disjoint, so it needs no double buffer; double or triple buffering is used only for the resources shared across the K **Ticks** in flight.
- **Patterns avoided:** ECS, per-**Cell** or per-**Element** polymorphism, singletons and global mutable state, a generic event bus, a plugin system, a scene graph, and dependency-injection frameworks.
- **One source of truth for Rust and HLSL:** The **Element** table is a `const` in `sim-core`, and its hash (result-changing fields only, see ADR-0006) goes into the **Snapshot**. A `build.rs` in `backend-gpu` generates `elements.hlsli` (IDs, densities, **Archetypes**, the **Cell** bit layout) from that table. `backend-cpu` calls the reference rule in `sim-core` directly. The HLSL rule is written by hand and checked by a mandatory differential test, CPU against GPU, on the same states. The table is never reloaded while a **World** is running (ADR-0003).
- **`unsafe`:** It appears only in `gpu`, and every block carries a `// SAFETY:` comment. Every other crate declares `#![forbid(unsafe_code)]`.
- **Errors:** Library crates use typed errors (`thiserror`) and `app` uses `anyhow`. Losing the GPU device is an explicit recoverable error (`DeviceLost`) that triggers the CPU fallback of ADR-0004. A `panic!` is reserved for broken invariants, which are bugs.
- **Logging:** `tracing` writes to the console and to a rotating file in `%LOCALAPPDATA%`. A `tracing-tracy` layer behind the `profiling` feature makes the CPU spans of ADR-0004 and the logs one system.
- **Configuration:** App settings live in a TOML file (`serde`) in `%APPDATA%`. They cover the performance knobs that can change at runtime and the UI preferences. An invalid settings file is logged as a warning and replaced by the defaults; it never aborts the app. The **World** configuration travels only inside the **Snapshot**.
