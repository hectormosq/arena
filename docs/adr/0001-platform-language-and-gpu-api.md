# Use Rust with Direct3D 12 (`windows-rs`) and HLSL/DXC on Windows

We will build this Windows falling-sand **Sandbox** (and the reusable foundation for future sandboxes) in **Rust**, targeting **Direct3D 12** (Agility SDK, Enhanced Barriers, multi-engine Direct/Compute/Copy queues) via Microsoft's **`windows-rs`** bindings, with **HLSL Shader Model 6.6+** shaders compiled through **DXC**. We chose this stack to combine compile-time data-race safety and clean Cargo workspace modularity on the CPU side with full, unobstructed hardware visibility and scalability on the GPU side.

## Considered Options

- **Rust + `wgpu` (WGSL):** Faster initial bring-up and safe Rust API, but intentionally hides pipeline barriers, memory heaps, and multi-queue async compute behind a single logical queue, caps baseline workgroup memory (`16 KiB`) and atomics (32-bit only), and lacks native RenderDoc capture support.
- **C++23 + Direct3D 12 + `SDL3`:** Strongest 1:1 alignment with Microsoft Learn samples, Unreal Engine, and Godot core internals, but rejected due to CMake/`vcpkg` build friction and lack of compile-time protection against silent undefined behavior and data races while learning multithreaded simulation.
- **C# / .NET 10 + `Silk.NET` / `ComputeSharp`:** Closest syntax to TypeScript and direct bridge to Unity and Godot C#, but rejected because the garbage collector (and `ComputeSharp`'s generated HLSL wrapper) obscures ownership, lifetime, and raw D3D12 resource mechanics.
- **Vulkan 1.3 + HLSL→SPIR-V (DXC):** Near-equivalent hardware transparency and cross-OS portability, deferred because Windows is the sole MVP target and D3D12 unlocks **PIX on Windows** compute debugging and timing captures; authoring shaders in HLSL keeps a SPIR-V/Vulkan backend viable later.
- **Zig 0.17.x:** Rejected as the primary foundation due to pre-1.0 churn (`@cImport` removal, LLVM 22 loop-vectorization workaround) and thinner Windows GPU tooling.

## Consequences

- **Accepted reference translation tax:** Most official D3D12 documentation, DirectX-Specs, and PIX samples are written in C++; we will consciously wrap `unsafe` `windows-rs` COM calls inside a tightly scoped GPU backend module and treat Microsoft Learn samples as architectural references.
- **Diagnostic & iteration baseline:** Configure `rust-lld.exe` on Windows for fast linking; use **PIX on Windows** (GPU + Timing Captures), **D3D12 Debug Layer + GBV + DRED**, **RenderDoc**, and **Tracy** (CPU profiling) across development and benchmarking.
- **Thin supporting crates only:** Use `winit` (window/input; `sdl3-rs` remains an optional swap if richer platform features are needed later), `glam` (math), and `rayon` (reference work-stealing comparison) while writing the **Cell** storage, staging rings, **Tick** loop, phased CPU stepper, and D3D12 pipeline/barrier management ourselves.
- **Ecosystem path:** Naturally leads toward Rust systems/gamedev (including Bevy and Godot GDExtension via Rust), while transferring core memory, concurrency, and GPU pipeline mastery to any engine or graphics API.
