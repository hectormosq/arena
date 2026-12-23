# UI Toolkits for a Rust + Direct3D 12 HUD

Research for [#18](https://github.com/hectormosq/arena/issues/18) (map [#12](https://github.com/hectormosq/arena/issues/12)). Gathered 2026-12-23 from crates.io, the official repositories and their READMEs and source. This note does not choose a toolkit. That decision belongs to [#19](https://github.com/hectormosq/arena/issues/19).

**Question:** Which immediate-mode or retained UI toolkits can draw the MVP HUD inside the shared D3D12 **Renderer** of a Rust + `winit` app (ADR-0001, ADR-0004, ADR-0005), and what does each one cost?

## Executive summary

- **No Rust UI toolkit has a maintained, safe, first-party Direct3D 12 renderer.** Every option needs one of three things: a painter we write ourselves, an official C++ backend reached through FFI, or a second graphics stack (`wgpu`).
- **egui 0.38.1** (2026-12-15) is the best-maintained candidate, and it is renderer-agnostic by design. It produces plain triangle meshes and texture deltas, and its README says a new integration is "easy". `egui-winit` 0.38.1 handles `winit` 0.30 input. The cost is a hand-written D3D12 painter in `renderer`: one PSO, per-frame vertex and index buffers, and font-texture uploads through the existing `UPLOAD` ring. `egui_plot` 0.39.0 covers telemetry graphs.
- **Dear ImGui through `dear-imgui-rs` 0.24.0** (2026-12-10, Dear ImGui v1.93.1, current upstream) is the strongest alternative. It is the only Rust route to the **official** `imgui_impl_dx12` backend, through the `backend-shim-dx12` feature of `dear-imgui-sys`, and ImPlot is excellent for live telemetry. The costs: a C++ build (cimgui), a raw `unsafe` shim with no safe renderer adapter, and one main maintainer (125 stars).
- **`imgui-rs` 0.12.0 is effectively stale.** Its last release was 2024-05-05, it wraps Dear ImGui 1.89.2, and the D3D12 renderers it lists are older still (`imgui-d3d12-renderer`, last pushed 2022; `imgui-windows-d3d12-renderer` 0.1.1, pinned to `imgui` 0.11 and `windows` 0.54). Not recommended.
- **Iced, Slint and the `egui-wgpu`-over-DX12 interop route** would each bring a second renderer or graphics stack into the app. That goes against ADR-0001 (no `wgpu`) and the single shared **Renderer** of ADR-0004.
- **Recommendation for #19 (not a decision):** egui + `egui-winit` + a custom D3D12 egui painter in `renderer`, with `egui_plot` for telemetry. If plotting quality or a quicker start counts for more than avoiding C++ FFI, choose `dear-imgui-rs` with `backend-shim-dx12` (plus ImPlot) instead.

## Candidates at a glance

| Candidate | Latest version (date) | D3D12 path | `winit` input | Maintenance signal |
| --- | --- | --- | --- | --- |
| `egui` + `egui-winit` | 0.38.1 (2026-12-15) | None first-party. Write a painter (meshes + textures), or use `egui-wgpu` 0.38.1 on `wgpu` 30's DX12 backend | `egui-winit` 0.38.1 → `winit ^0.30.13` | 33k stars; releases 0.37.0 (2026-10-15), 0.38.0 (2026-12-01), 0.38.1 (2026-12-15); ~14M recent downloads |
| `dear-imgui-rs` (Dear ImGui) | 0.24.0 (2026-12-10), Dear ImGui v1.93.1 | Official `imgui_impl_dx12` via `dear-imgui-sys` feature `backend-shim-dx12` (raw, `unsafe`) | `dear-imgui-winit` 0.24.0 → `winit ^0.30.13` | 125 stars; 30 crates released together; ~17k recent downloads |
| `imgui` (imgui-rs) | 0.12.0 (2024-05-05), Dear ImGui 1.89.2 | Community only: `imgui-d3d12-renderer` 0.8.5 (2022-03-08), `imgui-windows-d3d12-renderer` 0.1.1 (2024-03-18) | `imgui-winit-support` 0.13.0 (2024-09-30) → `winit ^0.30` | 3.1k stars, but last release 2024; last commit 2026-06-21 (typo fix) |
| `iced` | 0.14.0 (2025-12-07) | Only through `iced_wgpu` (wgpu → DX12) or `tiny-skia` (CPU) | Own `winit` shell | README: "currently experimental software" |
| `slint` | 1.19.1 (2026-11-24) | None. Renderers are femtovg (OpenGL ES 2.0), Skia and software (CPU) | Own platform layer; custom platform possible | Active; GPLv3, royalty-free or commercial license |
| `clay-layout` (Clay bindings) | 0.4.0 (2025-06-03) | Layout only: we draw its render commands ourselves | None; we feed it | 147 stars, last push 2026-08-09 |
| Hand-written HUD (e.g. `fontdue` 0.9.5 + a quad batch) | n/a | Ours, native | Ours, through `platform` | n/a |

Sources: crates.io API (`/api/v1/crates/<name>` and `/<version>/dependencies`) queried 2026-12-23; GitHub repository metadata through `gh api`.

## Candidate details

### egui

- **Rendering contract.** The README says: "egui itself doesn't know or care on what OS it is running or how to render things to the screen". Each frame, an integration gathers input, runs the UI code, handles the output (cursor changes, paste, *texture allocations*), and paints "the triangle mesh egui produces" ([README, Integrations](https://github.com/emilk/egui#integrations)). The frame API is `Context::begin_pass(RawInput)` → UI code → `Context::end_pass() -> FullOutput` → `Context::tessellate(...)` ([`context.rs`](https://github.com/emilk/egui/blob/main/crates/egui/src/context.rs)).
- **Vertex format.** `epaint::Vertex { pos: Pos2 (logical points), uv: Pos2, color: Color32 }`, with the color in "sRGBA with premultiplied alpha" ([`mesh.rs`](https://github.com/emilk/egui/blob/main/crates/epaint/src/mesh.rs)). The reference `egui-wgpu` shader treats vertex colors as gamma-space and converts between gamma and linear explicitly ([`egui.wgsl`](https://github.com/emilk/egui/blob/main/crates/egui-wgpu/src/egui.wgsl)). A D3D12 painter must match this: premultiplied-alpha blending (`ONE, INV_SRC_ALPHA`), and the right choice of an sRGB or UNORM render-target view. The reference `egui-wgpu` renderer is about 1,300 lines ([`renderer.rs`](https://github.com/emilk/egui/blob/main/crates/egui-wgpu/src/renderer.rs)). A D3D12 port would add root-signature and descriptor work on top of that.
- **D3D12 options.**
  1. *Custom painter (native).* No D3D12 egui renderer is published on crates.io, and a GitHub search for "egui d3d12" / "egui directx12" finds only an application-embedded one (`aufkrawall/dlssdl`). A D3D11 one exists (`egui-directx11` 0.13.0+egui-0.35.0, 2026-07-17, on `windows ^0.62.2`). It can serve as a structural reference.
  2. *`egui-wgpu` over `wgpu`'s DX12 backend (adapter).* `egui-wgpu` 0.38.1 requires `wgpu ^30`. `wgpu-hal` (latest 31.0.1) depends on `windows ^0.62`, while the newest `windows` crate is 0.101.0 (2026-11-30). Wrapping our own device in `wgpu` would bring a second copy of the COM bindings, plus `wgpu`'s own resource tracking, into the frame that ADR-0001 chose to keep explicit. Not recommended.
- **Input.** `egui-winit` 0.38.1 depends on `winit ^0.30.13`, `raw-window-handle ^0.6.2` and `windows-sys ^0.61.2` (crates.io dependency list).
- **Safety.** The egui workspace sets `unsafe_code = "deny"` ([`Cargo.toml`](https://github.com/emilk/egui/blob/main/Cargo.toml)). MSRV is 1.95.
- **Frame cost.** The README says: "For most cases you can expect `egui` to take up 1-2 ms per frame". Laying out a very large scroll area is the known slow case ([README, CPU usage](https://github.com/emilk/egui#cpu-usage)). This is the author's figure, not a measurement on this HUD.
- **Telemetry.** `egui_plot` 0.39.0 (2026-12-01, [emilk/egui_plot](https://github.com/emilk/egui_plot)) draws line plots, enough for a ring of N per-**Tick** records.

### Dear ImGui through `dear-imgui-rs`

- **Version and scope.** 0.24.0 "aligns with official Dear ImGui v1.93.1" ([README](https://github.com/Latias94/dear-imgui-rs)). Upstream v1.93.1 was released on 2026-11-26 ([ocornut/imgui releases](https://github.com/ocornut/imgui/releases)), so the bindings are current. They are built on the docking branch through cimgui. Extensions include `dear-implot` and `dear-implot3d`.
- **D3D12 path.** No safe D3D12 renderer crate exists. The first-party renderers are `wgpu`, `glow` and `ash`. Instead, `dear-imgui-sys` exposes official C++ backends behind feature gates: "An existing D3D12 application can enable `backend-shim-dx12`". Those shims "remain unsafe low-level" ([README](https://github.com/Latias94/dear-imgui-rs#low-level-backend-shim-and-android)). The shim's `dx12::InitInfo` takes the application's device, direct command queue, shader-visible CBV/SRV/UAV heap, in-flight frame count and a borrowed descriptor allocator. "The application binds the SRV heap, render target, and necessary resource states before drawing" ([BACKEND_SHIMS.md](https://github.com/Latias94/dear-imgui-rs/blob/main/docs/BACKEND_SHIMS.md)). This matches upstream's `ImGui_ImplDX12_InitInfo` with `SrvDescriptorAllocFn` / `SrvDescriptorFreeFn` and `ImGui_ImplDX12_RenderDrawData(draw_data, command_list)` ([`imgui_impl_dx12.h`](https://github.com/ocornut/imgui/blob/master/backends/imgui_impl_dx12.h)).
- **Caveat on the shim.** "A raw shim does not implement the safe `PendingFrame` reconciliation contract: a safe renderer adapter must process request-bound textures before drawing" ([CUSTOM_BACKENDS.md](https://github.com/Latias94/dear-imgui-rs/blob/main/docs/CUSTOM_BACKENDS.md)). The repo's `win32_dx12` example "wait[s] for each submitted buffer", whereas "production applications normally use an in-flight ring" (BACKEND_SHIMS.md). So we would still write a thin adapter, and its `unsafe` must live in `gpu` (ADR-0005).
- **Input.** `dear-imgui-winit` 0.24.0 → `winit ^0.30.13`.
- **Build and toolchain cost.** C++ sources are compiled (or prebuilt artifacts are used), so the build needs MSVC. All 30 crates require Rust 1.97.1 and must be upgraded together ([README](https://github.com/Latias94/dear-imgui-rs)). Releases churn: the migration guides cover 0.16 alpha → 0.20 → 0.23 → 0.24.
- **Telemetry.** ImPlot (`dear-implot` 0.24.0) is the strongest real-time plotting option in this survey.

### imgui-rs

Its README badge says "Dear ImGui Version 1.89.2". The latest release is v0.12.0 (2024-05-05), and the three most recent commits are small fixes, the last on 2026-06-21. The README lists `imgui-d3d12-renderer` among renderers that "may be out of date with `imgui-rs` releases" ([README](https://github.com/imgui-rs/imgui-rs)). That repo was last pushed 2022-08-17. `imgui-windows-d3d12-renderer` 0.1.1 is pinned to `imgui ^0.11.0` and `windows ^0.54.0`. Using either means forking a stale renderer onto an old Dear ImGui. Superseded by `dear-imgui-rs`.

### Iced, Slint, Clay

- **Iced:** "Two built-in renderers leveraging `wgpu` and `tiny-skia`", and "Iced is currently experimental software" ([README](https://github.com/iced-rs/iced)). It is retained (Elm-style) and owns its own shell, which is a poor fit for an overlay inside our **Renderer**.
- **Slint:** Its renderers are femtovg (OpenGL ES 2.0), Skia, and a CPU `software` renderer ([README](https://github.com/slint-ui/slint)). The only way into D3D12 is to render on the CPU into a pixel buffer and upload it every frame. Licensing is GPLv3, royalty-free or commercial.
- **Clay (`clay-layout`):** It does layout only and emits render commands that we would draw ourselves. That combines the painter cost of egui with fewer widgets, and the bindings are pre-1.0 (0.4.0).

### Hand-written HUD

A glyph atlas (`fontdue` 0.9.5, 2026-10-19) plus a batched textured-quad PSO in `renderer`. It has the most learning value and no dependency or version risk, and draw cost is trivial. But it has no widgets, layout, text input or plots. The ticket's live readouts plus the runtime knobs of ADR-0004 (backend selector, split ratio, **Tick** rate, K, Verify) amount to a real control panel, and building it would become a side project. This option is only worth it for a read-only overlay.

## Fit with the `ui` crate boundary (ADR-0005)

- `ui` may depend on a toolkit and on `runtime` (for the telemetry record type, which ADR-0004/0005 place in the `runtime` ring) but not on `sim-core`. Simulation-specific labels (**Element** names, backend names) reach it as plain view data built by `app`, such as strings and indices. This works the same way for every toolkit.
- **Who draws.** In both egui and Dear ImGui, the `ui` crate produces toolkit draw data (`Vec<ClippedPrimitive>` + `TexturesDelta` for egui, `ImDrawData` for Dear ImGui), and `renderer` (through `gpu`) records it into the frame's command list after the grid pass. With egui this means `renderer` depends on `epaint`, which contains no simulation types and so is allowed. With Dear ImGui the shim's `unsafe` calls must live in `gpu`, since only `gpu` may contain `unsafe` (ADR-0005). The other option, a toolkit-neutral draw list defined in `ui`, decouples `renderer` from the toolkit at the cost of one conversion per frame.
- **Input.** `egui-winit` / `dear-imgui-winit` take `winit` events. Open question for #19: does `platform` forward raw `winit` events to `ui`, or does `ui` see only `platform`'s own input type? The first option is less work. The second keeps `winit` out of `ui`.
- **Safety.** egui adds no `unsafe` to our crates. The Dear ImGui shim adds some to `gpu`. `#![forbid(unsafe_code)]` in `ui` holds either way, because it only covers our own code, not dependencies.

## Frame cost and telemetry suitability

- **CPU:** For egui, the only published figure is the author's "1-2 ms per frame" for typical UIs. No first-party figure was found for Dear ImGui. Both rebuild their draw data every frame. Neither figure was measured on this HUD. The official metric is wall time per **Tick** (ADR-0004), so the HUD's CPU time per frame should be its own Tracy span. That keeps it out of the **Tick** comparison.
- **GPU:** A HUD of this size produces a few thousand vertices and one font texture. Estimated cost: well under the grid pass. This is an estimate, to be checked with a D3D12 timestamp pair around the UI pass, which ADR-0004 already requires for rendering.
- **Live readouts:** Both toolkits redraw every frame, so a value that changes every **Tick** needs no invalidation logic. That is a structural advantage of immediate mode for telemetry. For plots of the last-N-**Ticks** ring, Dear ImGui's ImPlot is ahead and `egui_plot` is adequate.

## Recommendation (input to #19, not a decision)

1. **Preferred: egui 0.38 + `egui-winit` + a custom D3D12 painter in `renderer`, with `egui_plot`.** It is pure Rust with active releases. The painter is real D3D12 work that fits the project's learning goals (an upload ring, per-frame buffers for the K frames in flight, descriptor management), and it stays inside the existing **Renderer**. Main risk: a few days of painter work before the first pixel. Secondary risk: egui's release cadence (0.37.0 on 2026-10-15, 0.38.0 on 2026-12-01) means periodic API upgrades.
2. **Alternative: `dear-imgui-rs` 0.24 + `backend-shim-dx12` + ImPlot.** This is the official, battle-tested D3D12 backend and the best plotting option. Costs: C++ in the build, raw `unsafe` FFI to wrap in `gpu`, and dependence on a young, single-maintainer binding project.
3. **Avoid:** `imgui-rs` (stale), `egui-wgpu` / Iced over `wgpu` (a second graphics stack, against ADR-0001), Slint (a CPU raster upload, extra licensing terms), Clay (painter cost without widgets).

**What would change this:** A maintained, safe D3D12 renderer appearing for egui or `dear-imgui-rs` would remove most of the painter cost. If the HUD turns out to be read-only, the hand-written option wins. If rich multi-series plots become a must-have, `dear-imgui-rs` + ImPlot moves to first place.
