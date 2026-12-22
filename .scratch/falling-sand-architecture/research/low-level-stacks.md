# Low-Level Windows Stacks for a Falling-Sand Sandbox

*Research snapshot: December 2026.*

## Context & Vocabulary

This report evaluates thin, Windows-native programming language and framework stacks for building an interactive ~2M-**Cell** falling-sand **Sandbox** with configurable **Simulation Backends** (CPU multithreaded and GPU compute) that advance **Elements** by one discrete **Tick** (decoupled from the display frame rate). The developer comes from JavaScript/TypeScript and wants maximum learning visibility into systems programming, memory layout, thread scheduling, and explicit GPU resource management—plus a modular architecture reusable across future **Sandboxes**.

All candidates are evaluated against five criteria:
1. **GPU compute & 2D pixel presentation** ergonomics on Windows.
2. **CPU multithreading, memory layout (SoA/AoS), and SIMD** ergonomics.
3. **Windows toolchain, compilation speed, profiling, and debugging**.
4. **Learning curve and mental-model transfer** for a JS/TS developer.
5. **Ecosystem health, maintainability, and modularity** for future **Sandboxes**.

---

## Comparison Matrix

| Criterion | Rust (`wgpu` / `ash` / `windows-rs`) | C++20/23 (`SDL3` / D3D12 / Dawn) | C# / .NET 10 (`ComputeSharp` / `Silk.NET`) | Zig 0.17.x (native / C interop) |
| :--- | :--- | :--- | :--- | :--- |
| **Current stability (late 2026)** | Stable compiler & ecosystem; [`wgpu` v31.0.1](https://crates.io/crates/wgpu), [`std::simd` nightly-only](https://github.com/rust-lang/rust/issues/86656) | Mature; MSVC `/std:c++23` production-stable, [`SDL3` 3.4.x](https://github.com/libsdl-org/SDL/releases) stable ABI | Mature; [.NET 10 LTS](https://learn.microsoft.com/en-us/dotnet/core/releases-and-support) (supported until Nov 14, 2028) | Pre-1.0, active breaking changes ([0.17.1](https://ziglang.org/download/) in Nov 2026) |
| **GPU compute & 2D presentation** | Strong & safe via [`wgpu`](https://github.com/gfx-rs/wgpu) (DX12 + Vulkan + WGSL); raw escape hatches via [`ash`](https://github.com/ash-rs/ash) / [`windows-rs`](https://github.com/microsoft/windows-rs) | Maximum control via D3D12 + [`DXC`](https://github.com/microsoft/DirectXShaderCompiler), or streamlined via [`SDL_GPU`](https://wiki.libsdl.org/SDL3/CategoryGPU) + [`SDL_shadercross`](https://github.com/libsdl-org/SDL_shadercross) | Easiest compute ergonomics via [`ComputeSharp`](https://github.com/Sergio0694/ComputeSharp) (Windows D3D12 only); raw bindings via [`Silk.NET`](https://github.com/dotnet/Silk.NET) | Thin C bindings to Vulkan/D3D12/`SDL3`; smallest ecosystem of safe wrappers |
| **CPU threads, SoA/AoS & SIMD** | Explicit SoA/AoS, zero-cost slices, [`rayon`](https://github.com/rayon-rs/rayon) work-stealing; stable SIMD via [`core::arch`](https://doc.rust-lang.org/core/arch/) or crates (`wide`, `pulp`, `fearless_simd`) | Full manual layout, `std::jthread`/`std::barrier`, vendor intrinsics; C++26 `<simd>`/`std::execution` not yet baseline | `[StructLayout]`, `Span<T>`/`Memory<T>`, `Parallel.For`, stable [`Vector256<T>`/`Vector512<T>`](https://learn.microsoft.com/dotnet/standard/simd); GC still present | Explicit allocators, packed/struct layout, `@Vector` builtin, `std.Thread.Pool`; LLVM 22 loop-vec workaround |
| **Windows toolchain & debugging** | Single toolchain via [`cargo`](https://doc.rust-lang.org/cargo/); faster links with `rust-lld.exe`; solid PDB/PIX/RenderDoc/Tracy | CMake + [`vcpkg`](https://github.com/microsoft/vcpkg) manifest mode; best-in-class Visual Studio & [PIX](https://devblogs.microsoft.com/pix/) integration | Fastest iteration via `dotnet` CLI & VS; [NativeAOT](https://learn.microsoft.com/dotnet/core/deploying/native-aot/) optional; managed + PIX/RenderDoc | Single-binary compiler + `zig cc`, PDB dedup fixes in [0.17.0](https://ziglang.org/download/0.17.0/release-notes.html); ZLS lags breaking releases |
| **JS/TS learning curve** | Steep upfront (borrow checker, lifetimes), high payoff: catches data races at compile time | Steepest overall (headers, UB, manual memory, CMake/`vcpkg` friction) | Gentlest syntax (closest to TS), steepest conceptual trap if GC/managed abstractions hide resource ownership | Clean, small syntax; minimal magic, but pre-1.0 churn creates learning friction |
| **Modularity & future Sandboxes** | Best workspace/crate boundary enforcement for swappable **Simulation Backends** | Flexible static libraries; requires discipline and build hygiene | Clean project/interface separation; `ComputeSharp` ties shaders to Windows D3D12 | Simple modules (`build.zig`), though dependency pinning breaks across Zig minor bumps |

---

## Candidate Evaluations

### 1. Rust (`wgpu`, `ash` / `windows-rs`, `winit` / `sdl3-rs`, `rayon`, SIMD)

- **GPU compute & 2D presentation:** [`gfx-rs/wgpu`](https://github.com/gfx-rs/wgpu) (latest release line **v31.x**, [`v31.0.1`](https://crates.io/crates/wgpu) on crates.io as of late 2026) implements the WebGPU model natively on top of **Direct3D 12** and **Vulkan** on Windows. Compute shaders are written in **WGSL** and compiled via **Naga** to HLSL (for D3D12, supporting `DXC`/`FXC`) or SPIR-V (for Vulkan). Notably, `v31.0.0` removed the optional `parking_lot` feature flag and uses `parking_lot` unconditionally via `wgpu-sync` when `std` is enabled ([wgpu releases](https://github.com/gfx-rs/wgpu/releases)). For 2D presentation, a compute **Tick** writes to a storage buffer/texture and presents a full-screen quad—or you can graduate to raw Vulkan via [`ash-rs/ash`](https://github.com/ash-rs/ash) or raw Direct3D 12 via Microsoft's official [`microsoft/windows-rs`](https://github.com/microsoft/windows-rs). Windowing options are pure-Rust [`rust-windowing/winit`](https://github.com/rust-windowing/winit) or idiomatic SDL3 bindings via [`vhspace/sdl3-rs`](https://github.com/vhspace/sdl3-rs).
- **CPU multithreading, memory layout & SIMD:** Rust gives deterministic SoA/AoS control with contiguous `Vec<T>` buffers and explicit `#[repr(C)]` layout. [`rayon-rs/rayon`](https://github.com/rayon-rs/rayon) provides work-stealing data parallelism (`.par_iter()`) and pairs cleanly with per-thread SIMD kernels. Portable [`std::simd`](https://doc.rust-lang.org/std/simd/) ([tracking issue #86656](https://github.com/rust-lang/rust/issues/86656)) **remains nightly-only in 2026**; on stable Rust, use [`core::arch`](https://doc.rust-lang.org/core/arch/) intrinsics (e.g., AVX2 on `x86_64`) or stable ecosystem crates: [`linebender/fearless_simd`](https://github.com/linebender/fearless_simd), [`Lokathor/wide`](https://github.com/Lokathor/wide), or [`sarah-quinones/pulp`](https://github.com/sarah-quinones/pulp).
- **Windows toolchain, compile speed, profiling & debugging:** [`cargo`](https://doc.rust-lang.org/cargo/) eliminates C/C++ package-manager friction. Default MSVC linking (`link.exe`) can slow iterative builds and bloat `.ilk` files; configuring `linker = "rust-lld.exe"` under `[target.x86_64-pc-windows-msvc]` in `.cargo/config.toml` and trimming dev debug info (`debug = "line-tables-only"`, `debug = false` for dependencies) substantially improves iteration speed. Rust binaries generate PDBs and work directly with [PIX on Windows](https://devblogs.microsoft.com/pix/) (on D3D12), [RenderDoc](https://renderdoc.org/), and [Tracy](https://github.com/wolfpld/tracy).
- **JS/TS mental-model transfer:** Ownership, borrowing, and `Send`/`Sync` enforce discipline that prevents use-after-free and data races across **Cell** chunks at compile time—valuable precisely when learning CPU multithreading. The initial learning curve is steeper than C#, because lifetimes and mutable aliasing rules surface immediately when writing double-buffered grids.
- **Ecosystem & modularity:** Cargo workspaces make it trivial to separate `core-sim` (data layouts, **Element** rules, **Tick** trait), `backend-cpu`, `backend-wgpu`, and `app-shell`, maximizing reuse across future **Sandboxes**.

---

### 2. C++20/23 (`SDL3` / Direct3D 12 / Vulkan / Dawn WebGPU, `DXC`, CMake/`vcpkg`)

- **GPU compute & 2D presentation:** Three clean tiers exist on Windows:
  1. **Direct3D 12 + Agility SDK + [`DXC`](https://github.com/microsoft/DirectXShaderCompiler):** Maximum Windows-native learning depth and direct access to [PIX](https://devblogs.microsoft.com/pix/) GPU Captures, shader debugging, Dr. PIX, and enhanced barriers. Steepest boilerplate.
  2. **[`SDL3`](https://github.com/libsdl-org/SDL/releases) (`3.2.0` stable ABI Jan 2025; `3.4.x` feature line in 2026) with [`SDL_GPU`](https://wiki.libsdl.org/SDL3/CategoryGPU):** Lightweight explicit API supporting D3D12, Vulkan, and Metal with full compute pass support ([`SDL_CreateGPUComputePipeline`](https://wiki.libsdl.org/SDL3/SDL_CreateGPUComputePipeline), storage buffers/textures, dispatches) plus [`libsdl-org/SDL_shadercross`](https://github.com/libsdl-org/SDL_shadercross) to cross-compile HLSL/SPIR-V to DXIL/DXBC/SPIR-V/MSL. Runnable references live at [examples.libsdl.org](https://examples.libsdl.org/).
  3. **[`Dawn`](https://dawn.googlesource.com/dawn):** Google's C/C++ WebGPU implementation with its **Tint** WGSL compiler, targeting D3D12/Vulkan natively. Good if you specifically want WebGPU portability in C++ (also available via [`vcpkg`](https://github.com/microsoft/vcpkg)), though heavier to build/integrate than `SDL3`.
- **CPU multithreading, memory layout & SIMD:** Unmatched low-level control over custom allocators, cache-line alignment, and SoA/AoS buffers. C++20 provides `std::jthread` (RAII + `std::stop_token`) and `std::barrier` for multi-phase **Tick** synchronization. Higher-level composable task graphs (`std::execution`, P2300) and portable `<simd>` (`std::datapar`) are **C++26 targets**, so production C++23 projects rely on custom thread pools, vendor intrinsics (`<immintrin.h>`), or libraries.
- **Windows toolchain, compile speed, profiling & debugging:** MSVC treats `/std:c++23` as production-stable (`/std:c++23preview` became a deprecated alias; pair with `/permissive- /utf-8 /Zc:__cplusplus` in CMake). [`microsoft/vcpkg`](https://github.com/microsoft/vcpkg) in manifest mode (`vcpkg.json`) manages packages like `sdl3`, `directx-dxc`, and `dawn` reproducibly. Debugging and profiling on Windows are unmatched with Visual Studio, [PIX on Windows](https://devblogs.microsoft.com/pix/), [RenderDoc](https://renderdoc.org/), and [Tracy](https://github.com/wolfpld/tracy).
- **JS/TS mental-model transfer:** Hardest on-ramp. Build-system complexity (CMake + `vcpkg` + linker flags), header/module splits, and silent undefined behavior (data races, dangling pointers, uninitialized memory) mean debugging mistakes can teach frustration before systems intuition—though once mastered, it matches how every GPU API and OS textbook is written.
- **Ecosystem & modularity:** Decades-long stability and zero runtime overhead. Clean modular libraries are completely achievable, but boundary enforcement depends on developer discipline rather than the language toolchain.

---

### 3. C# / .NET 10 (`ComputeSharp`, `Silk.NET`, `Parallel.For`, SIMD)

- **GPU compute & 2D presentation:**
  - **[`Sergio0694/ComputeSharp`](https://github.com/Sergio0694/ComputeSharp)** (3.x series on [GitHub Releases](https://github.com/Sergio0694/ComputeSharp/releases)) lets you write D3D12 compute shaders and D2D1 pixel shaders in a C# subset translated **at compile time via Roslyn source generators** into HLSL—making it trimming- and [NativeAOT](https://learn.microsoft.com/dotnet/core/deploying/native-aot/)-compatible, with WARP CPU fallback and `InteropServices.GetID3D12Device`/`GetID3D12Resource` hooks. **Key limitation:** strictly Windows-only (D3D12/D2D1; no Vulkan/Metal/OpenGL), and its abstraction intentionally hides D3D12 command lists, barriers, and descriptor heaps.
  - **[`dotnet/Silk.NET`](https://github.com/dotnet/Silk.NET)** ([releases](https://github.com/dotnet/Silk.NET/releases)) provides thin, high-speed bindings to D3D12, Vulkan, OpenGL, and WebGPU—exposing raw native concepts nearly 1:1 with C++ if you want true GPU resource management visibility.
- **CPU multithreading, memory layout & SIMD:** Structs support `[StructLayout(LayoutKind.Sequential | Explicit)]` for predictable AoS/SoA buffers, and [`System.Runtime.Intrinsics`](https://learn.microsoft.com/dotnet/api/system.runtime.intrinsics) exposes stable [`Vector256<T>`](https://learn.microsoft.com/dotnet/api/system.runtime.intrinsics.vector256-1) and [`Vector512<T>`](https://learn.microsoft.com/dotnet/api/system.runtime.intrinsics.vector512-1) ([.NET SIMD docs](https://learn.microsoft.com/dotnet/standard/simd)). Two sharp edges matter for **Sandbox** work:
  1. `Span<T>` is a stack-only `ref struct`, so it **cannot** be captured across `Parallel.For` lambdas—use `Memory<T>` (or pinned pointers) and slice a local `Span<T>` inside each worker iteration.
  2. When publishing with [NativeAOT](https://learn.microsoft.com/dotnet/core/deploying/native-aot/), wide intrinsics (`Vector512<T>`) are compiled for a fixed target RID rather than runtime-specialized by RyuJIT, so guard paths with `IsHardwareAccelerated` / `Avx512F.IsSupported`.
- **Windows toolchain, compile speed, profiling & debugging:** [.NET 10](https://learn.microsoft.com/en-us/dotnet/core/releases-and-support) (released November 11, 2025) is **LTS** with 3 years of support through **November 14, 2028**. `dotnet` CLI and Visual Studio deliver the fastest compile-run-debug loop of all four candidates, and native interop works with [PIX](https://devblogs.microsoft.com/pix/) and [RenderDoc](https://renderdoc.org/).
- **JS/TS mental-model transfer:** Smoothest syntax transition from TypeScript (async, generics, interfaces, garbage collection, IDE ergonomics). The trade-off for a systems-learning goal is that the GC and `ComputeSharp`'s shader generator can mask lifetime, heap allocation, barrier, and memory-ownership mechanics unless you deliberately drop down to unmanaged buffers and `Silk.NET`.
- **Ecosystem & modularity:** Clean solution/project boundaries and excellent long-term Windows support. Less ideal if you later want web/WASM portability for a **Simulation Backend** or strictly deterministic zero-GC memory learning.

---

### 4. Zig (`0.17.x`, native / C interop)

- **Current Windows stability (late 2026):** Zig remains **pre-1.0** with rapid breaking changes. Latest stable is **0.17.1** (Nov 3, 2026, bug-fix patch over [0.17.0](https://ziglang.org/download/0.17.0/release-notes.html); [downloads](https://ziglang.org/download/)). Recent breaking cycles include:
  - **[0.15.x](https://ziglang.org/download/0.15.1/release-notes.html):** "Writergate" I/O API changes and faster x86 debug backend.
  - **[0.16.0](https://ziglang.org/download/0.16.0/release-notes.html) (Apr 2026):** "I/O as an Interface" and packed-union backing types.
  - **[0.17.0](https://ziglang.org/download/0.17.0/release-notes.html) (Oct 2026):** Build Server Protocol (BSP) rework, **`@cImport` removed** from the language in favor of an external `translate-c` package (`std.Build.Step.TranslateC` deprecated), `@bitCast` vector/array changes, and `std.builtin` → `std.lang` renames.
- **GPU compute & 2D presentation:** Zig offers seamless C ABI interop with Vulkan, D3D12, or `SDL3`, but has no first-party mature compute/windowing stack matching `wgpu`, `SDL_GPU`, or `ComputeSharp`. Using C headers now requires wiring the external `translate-c` package in `build.zig.zon`.
- **CPU multithreading, memory layout & SIMD:** Excellent learning clarity—explicit allocators passed by parameter, crisp packed structs/SoA layouts, `std.Thread.Pool`, and the built-in `@Vector(N, T)` SIMD type. However, **0.17.0** (upgraded to **LLVM 22.1.8**) keeps **loop vectorization temporarily disabled** due to an upstream LLVM miscompilation bug (pending LLVM 23), and includes a workaround for an LLVM bug affecting `aarch64-windows`.
- **Windows toolchain, compile speed, profiling & debugging:** Ships as a self-contained toolchain with `zig cc`, and 0.17.0 improved `std.debug.Pdb` (deduplicating inline source locations). However, flagship incremental compilation (`-fincremental --watch`) targets `x86_64-linux` ELF first rather than Windows, and **ZLS** lags breaking `build.zig`/BSP shifts on 0.17.x.
- **JS/TS mental-model transfer & maintainability:** Zig's "no hidden control flow, no hidden allocations" philosophy is genuinely great for learning systems fundamentals. For a primary, reusable multi-**Sandbox** foundation in late 2026, pre-1.0 churn and smaller Windows graphics tooling make it better suited as a focused side experiment than the main foundation.

---

## Baseline Contrast: Full Game Engines (Godot, Unity, Unreal)

Full engines can run compute shaders—they are not incapable of a 2M-**Cell** **Sandbox**—but they actively obscure the exact mechanics this project is designed to teach:

- **Godot 4 (`RenderingDevice`):** Exposes low-level GLSL compute shaders and buffers over Vulkan/D3D12/Metal ([compute shader tutorial](https://docs.godotengine.org/en/stable/tutorials/shaders/compute_shaders.html), [`RenderingDevice` docs](https://docs.godotengine.org/en/stable/classes/class_renderingdevice.html)). Still wraps the simulation inside Godot's scene tree, frame loop, resource ownership, and GDScript/C# runtime.
- **Unity (`ComputeShader` / `ComputeBuffer`):** Straightforward `.compute` HLSL kernels ([manual](https://docs.unity3d.com/Manual/class-ComputeShader.html), [`ComputeShader` API](https://docs.unity3d.com/ScriptReference/ComputeShader.html), [`ComputeBuffer` API](https://docs.unity3d.com/ScriptReference/ComputeBuffer.html)). You learn kernel dispatch syntax, but Unity owns device creation, memory residency, barrier insertion, synchronization, and the main loop.
- **Unreal Engine (RDG):** The [Render Dependency Graph](https://dev.epicgames.com/documentation/en-us/unreal-engine/rendering-dependency-graph) (`FRDGBuilder`, source in [`EpicGames/UnrealEngine`](https://github.com/EpicGames/UnrealEngine)) models compute passes, lifetimes, and automatic barrier insertion at AAA scale. That design teaches *engine-scale deferred graph architecture* rather than raw GPU fundamentals, with massive compile/iteration overhead for a 2D **Sandbox**.

**Bottom line:** Full engines optimize for *shipping content quickly*; thin native stacks optimize for *understanding every byte, thread, **Tick**, and GPU barrier you pay for*.

---

## Key Trade-Offs & Recommendations for a JS/TS Developer

1. **Best overall balance — Rust + `wgpu` (`v31.x`) + `rayon` + `winit` (or `sdl3-rs`):**
   - Teaches memory ownership, SoA/AoS layout, lock-free/work-stealing multithreading, and explicit GPU compute pipelines/bind groups/buffers **without** drowning in CMake/`vcpkg`, UB debugging, or D3D12 COM boilerplate.
   - Cargo workspaces cleanly isolate pure **Sandbox** logic from swappable **Simulation Backends** (`cpu`, `wgpu`, future `ash`/`windows-rs` D3D12 backends), and `wgpu`/WGSL keeps a clean mental bridge to browser WebGPU if you ever port a **Sandbox** to the web.
   - Main caveat: configure `rust-lld.exe` on Windows, accept a steeper Week 1–2 with the borrow checker, and use `core::arch` / `wide` / `pulp` / `fearless_simd` rather than nightly `std::simd`.

2. **Best for maximum Windows/D3D12 & industry graphics depth — C++23 + `SDL3` (`SDL_GPU` + `SDL_shadercross`) + CMake/`vcpkg`:**
   - Choose this if your primary goal is mastering C++ itself, Visual Studio + [PIX on Windows](https://devblogs.microsoft.com/pix/) HLSL shader debugging, and eventually dropping straight down to raw Direct3D 12 + Agility SDK + `DXC`.
   - Start with `SDL_GPU` rather than raw D3D12 so you get a working compute **Tick** and 2D presentation quickly, then optionally add a raw D3D12 **Simulation Backend** behind the same interface.

3. **Best for gentlest syntax transition — C# / .NET 10 LTS + `Silk.NET` (with optional `ComputeSharp` prototype):**
   - Choose this if you want to stay closer to TypeScript syntax and iterate fastest while learning data layouts (`[StructLayout]`, `Memory<T>`) and GPU math.
   - Avoid relying solely on `ComputeSharp` if your core objective is learning low-level GPU resource management (barriers, descriptors, command queues); pair or follow it with `Silk.NET` so nothing stays hidden.

4. **Avoid as the main foundation (for now) — Zig 0.17.x:**
   - Great language philosophy, but `@cImport` removal, pre-1.0 stdlib churn (0.15 → 0.16 → 0.17), ZLS lag, disabled LLVM 22 loop vectorization, and thinner Windows GPU tooling add friction unrelated to **Sandbox** simulation concepts. Revisit after 1.0 or for a small standalone CPU-only experiment.
