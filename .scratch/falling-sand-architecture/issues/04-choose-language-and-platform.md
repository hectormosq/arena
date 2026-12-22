# Choose Language, Platform, and GPU API

Type: grilling
Status: resolved
Blocked by: 01, 02

## Question

Based on the findings from [Evaluate Low-Level Windows Stacks](./01-research-low-level-stacks.md) and [Evaluate Windows GPU Compute APIs](./02-research-gpu-compute-apis.md), which implementation language, windowing/graphics/compute API, build system, and profiling/debugging toolkit should we commit to for this Windows **Sandbox** (and use as the foundation for future sandboxes)?

Specifically decide:
- Primary language (and explain why it beats the runner-up for both performance and learning value from a JS/TS background).
- Graphics/compute API and shader language.
- Minimal supporting libraries (windowing, input, math, profiling) vs. writing pieces from scratch for learning.
- Whether to record this decision as an ADR in `docs/adr/`.

## Answer

Decided and recorded in [ADR-0001: Use Rust with Direct3D 12 (`windows-rs`) and HLSL/DXC on Windows](../../../docs/adr/0001-platform-language-and-gpu-api.md).

- **Primary language:** **Rust** (stable, Cargo workspaces, `rust-lld.exe` linker on Windows). Chosen over C++23 and C#/.NET 10 for compile-time data-race safety on multithreaded **Cell** steppers, explicit SoA/AoS memory control, and strict workspace module boundaries reusable across future **Sandboxes** (natural ecosystem path toward Bevy and Rust GDExtension for Godot).
- **Graphics/compute API & shader language:** **Direct3D 12** (Agility SDK, Enhanced Barriers, explicit Direct/Compute/Copy queues, non-auto-syncing `READBACK` heaps) via **`windows-rs`**, with **HLSL SM 6.6+** compiled via **DXC**. Chosen over `wgpu` for maximum GPU hardware transparency, multi-queue async compute scalability, 64-bit atomics/wave intrinsics, and full debugging; authoring shaders in HLSL preserves a clean DXC→SPIR-V path to Vulkan later.
- **Accepted trade-off:** Translating C++ Microsoft Learn / DirectX-Specs D3D12 samples into scoped `unsafe` Rust COM calls while learning both Rust and D3D12.
- **Thin supporting crates vs. hand-rolled core:** Use `winit` (window/input; `sdl3-rs` remains an optional swap), `glam` (math), and `rayon` (optional work-stealing baseline), while writing **Cell** storage, staging rings, **Tick** loop, phased stepper, and D3D12 resource/barrier orchestration ourselves.
- **Debugging & profiling toolkit:** **PIX on Windows** (GPU + Timing Captures), **D3D12 Debug Layer + GBV + DRED**, **RenderDoc**, and **Tracy**.
