# Evaluate Low-Level Windows Stacks

Type: research
Status: resolved

## Question

Which low-level Windows-native programming languages and thin framework stacks are best suited for building a learning-focused, ~2M-cell falling-sand **Sandbox** with configurable CPU multithreading and GPU compute shaders, clean decoupled architecture, and reusability across future sandboxes?

Compare primary candidates against official/primary documentation:
- **Rust** (e.g., `wgpu`, `ash`/Vulkan, `windows-rs`/D3D12, `sdl3` or `winit`, `rayon`, SIMD)
- **C++20/23** (e.g., `SDL3`, Direct3D 12 / Vulkan / Dawn WebGPU, DXC, CMake/vcpkg)
- **C# / .NET** (e.g., `Silk.NET`, `ComputeSharp`, Direct3D 12 / Vulkan, multithreading/SIMD)
- **Zig** (current Windows stability, build system, C/Vulkan/D3D12 interop, ecosystem maturity)

Include a brief contrast baseline explaining how full engines (Godot, Unity, Unreal) compare specifically on learning visibility into physics, memory, threads, and GPU resources.

Evaluate each candidate on:
1. GPU compute & 2D pixel presentation ergonomics on Windows.
2. CPU multithreading, memory layout control (SoA/AoS), and SIMD ergonomics.
3. Windows toolchain, compilation speed, profiling, and debugging experience.
4. Learning curve and mental-model transfer for a JavaScript/TypeScript developer.
5. Ecosystem health, long-term maintainability, and clean modularity for future sandboxes.

Save findings to `.scratch/falling-sand-architecture/research/low-level-stacks.md` with primary-source citations.

## Answer

For a JS/TS developer building a learning-focused ~2M-**Cell** falling-sand **Sandbox** on Windows with swappable CPU/GPU **Simulation Backends** and clean reuse across future **Sandboxes**, **Rust + `wgpu` (v31.x) + `rayon` + `winit`/`sdl3-rs`** offers the best overall balance: compile-time data-race safety, explicit SoA/AoS layout, Cargo workspace modularity, clean WebGPU-aligned compute shaders, and native D3D12/Vulkan execution without CMake/`vcpkg` or UB friction. **C++23 + `SDL3` (`SDL_GPU` + `SDL_shadercross`)** is the strongest alternative when raw Direct3D 12 + PIX/HLSL shader debugging mastery is the primary goal, while **C# / .NET 10 LTS** offers the gentlest syntax transition (use `Silk.NET` rather than only `ComputeSharp` to keep GPU resource mechanics visible). **Zig (0.17.1)** remains pre-1.0 with breaking churn (`@cImport` removed, disabled LLVM 22 loop vectorization, Linux-first incremental compilation), making it better as a side experiment than the main foundation. Full engines (Godot, Unity, Unreal) expose compute APIs but obscure memory, thread, **Tick**, and barrier ownership.

Full matrix, citations, and trade-offs: [low-level-stacks.md](../research/low-level-stacks.md).
