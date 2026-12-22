# Define Clean Architecture, Module Boundaries, and Design Patterns

Type: grilling
Status: resolved
Blocked by: 04, 07

## Question

Building on [Choose Language, Platform, and GPU API](./04-choose-language-and-platform.md) and [Design Configurable CPU, GPU, and Hybrid Execution Architecture](./07-configurable-compute-backend-architecture.md), what module boundaries, dependency rules, and design patterns should structure the codebase so it stays clean, readable, well-practiced, and reusable across future sandboxes without over-engineering a generic game engine?

Specifically resolve:
- High-level architectural layers / bounded modules (e.g., core simulation model, backend implementations, rendering/presentation, platform/window/input, UI/telemetry, app composition root) and strict dependency direction between them.
- Which concrete design patterns belong here (e.g., Strategy/Port-Adapter for **Simulation Backends**, Data-Oriented Design for **Cell** grids, Command queue for user brushes/config changes, Double Buffering, Fixed-Timestep Game Loop, Registry/Data-driven definitions for **Elements**) — and which patterns to deliberately avoid.
- Clear boundary between "reusable foundation for future sandboxes" and "falling-sand-specific simulation logic."
- Configuration persistence, error handling, and logging conventions.
- Whether to record the core architecture and backend contract as an ADR in `docs/adr/`.

## Answer

Resolved by grilling on 2026-12-21. Recorded as [ADR-0005](../../../docs/adr/0005-layered-workspace-around-pure-sim-core.md).

- **Reuse boundary:** The foundation is `platform` (`winit`), `gpu` (D3D12 device, queues, rings, PSOs, DXC), and `runtime` (fixed-step loop, telemetry ring, logging). These crates never depend on simulation types. Everything that knows about **Cells**, **Elements**, or the **Lattice** is specific to falling sand. No generic engine is built up front.
- **Workspace and dependency direction:** `sim-core` is pure: no I/O, no `windows-rs`, no dependency on other workspace crates. The adapters are `backend-cpu`, `backend-gpu`, and `backend-hybrid`, beside `renderer` and `ui`. `session` is the headless orchestrator: accumulator, **Command** queue and log, **Snapshot**/checksum switching, Verify, device-loss fallback. `app` is the only composition root. Dependencies point only downward.
- **Backend dispatch:** `Box<dyn SimulationBackend>`, with the trait defined in `sim-core`.
- **Patterns adopted:** Port/Adapter; data-oriented flat grids; a **Command** queue stamped with the **Tick** it applies to; a fixed-step accumulator; a `const` **Element** table with a closed `match` on the **Archetype**. The grid is updated in place, with no double buffer; double or triple buffering is used only for resources shared across the K **Ticks** in flight.
- **Patterns avoided:** ECS, per-**Cell** or per-**Element** polymorphism, singletons, a generic event bus, plugins, a scene graph, and dependency-injection frameworks.
- **Element table:** A `const` table in `sim-core`, hashed into the **Snapshot**, never reloaded while a **World** is running. A `build.rs` in `backend-gpu` generates `elements.hlsli` from it. The HLSL rule is written by hand and checked by a mandatory differential test, CPU against GPU.
- **Errors and `unsafe`:** `thiserror` in libraries and `anyhow` in `app`. `DeviceLost` is a recoverable error. A panic means a broken invariant. `unsafe` appears only in `gpu`, with `// SAFETY:` comments; every other crate uses `#![forbid(unsafe_code)]`.
- **Logging:** `tracing` (console plus a rotating file in `%LOCALAPPDATA%`), with an optional `tracing-tracy` layer behind the `profiling` feature.
- **Configuration:** App settings in TOML in `%APPDATA%`; an invalid file falls back to the defaults with a warning. The **World** configuration lives only in the **Snapshot**. Saving **Snapshots** to disk is deferred (map fog).
- **Glossary:** Unchanged. "Foundation" is architecture vocabulary, not domain language.
