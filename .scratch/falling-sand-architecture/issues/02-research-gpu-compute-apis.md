# Evaluate Windows GPU Compute APIs

Type: research
Status: resolved

## Question

Which GPU compute and presentation API on Windows best fits a configurable CPU / GPU / hybrid falling-sand **Sandbox** targeting ~1920×1080 (~2M **Cells**) at 60 FPS with strong learning value and debuggability?

Compare primary-source specifications and official documentation for:
- **Direct3D 12** (HLSL, DXC, root signatures, resource barriers, Enhanced Barriers)
- **Vulkan** (SPIR-V via GLSL/HLSL, synchronization2, dynamic rendering)
- **WebGPU / `wgpu` / Dawn** (WGSL, cross-backend over D3D12/Vulkan, compute shader limits and subgroup/atomic features)
- **ComputeSharp** (C# source-generated HLSL over D3D12)
- **CUDA** (brief note on compute ergonomics vs. NVIDIA-only lock-in and graphics interop overhead)

Evaluate each API on:
1. Boilerplate vs. educational transparency (how clearly you learn GPU pipelines, barriers, memory heaps, and queues).
2. Buffer/texture interop for updating and displaying a ~2M-cell pixel grid every frame.
3. Atomic operations, shared memory / workgroups, and subgroup support relevant to cellular automata.
4. CPU↔GPU transfer, async compute, staging/readback costs (critical for hybrid mode and profiling).
5. Hardware portability (NVIDIA / AMD / Intel on Windows) and tooling (PIX, RenderDoc, Nsight, validation layers).

Save findings to `.scratch/falling-sand-architecture/research/gpu-compute-apis.md` with primary-source citations.

## Answer

**Direct3D 12** (with Agility SDK, Enhanced Barriers, and HLSL Shader Model 6.6+ via DXC) is the strongest primary API for a Windows falling-sand **Sandbox** targeting ~1920×1080 (~2M **Cells**, ~8–17 MB double-buffered state + ~8.3 MB RGBA8 display texture) at 60 FPS with a configurable CPU / GPU / hybrid **Simulation Backend**:

- **Maximum Windows learning value & control:** Exposes root signatures, descriptor/memory heaps (`DEFAULT`, `UPLOAD`, `GPU_UPLOAD`, `READBACK`), orthogonal **Enhanced Barriers** (`SYNC`/`ACCESS`/`LAYOUT`), and explicit **Direct / Compute / Copy** queues synchronized via `ID3D12Fence` (readback `Map()` does not auto-sync, ideal for non-blocking hybrid ring buffers).
- **Strongest Windows debuggability:** Pairs natively with **PIX on Windows** (HLSL step-through compute debugging + async-compute Timing Captures), D3D12 Debug Layer, **GBV**, **DRED**, **RenderDoc**, **NVIDIA Nsight Graphics**, and **AMD RGP** *(note: Intel GPA reached EOL after 2025.1)*.
- **Key runner-up & alternatives:** **Vulkan 1.3** (`synchronization2`, `dynamic_rendering`, `timeline_semaphore`, optional HLSL→SPIR-V via DXC) matches hardware transparency and adds cross-OS portability with strong SyncVal/GPU-AV/RenderDoc/Nsight/RGP tooling. **WebGPU (`wgpu` / Dawn)** lowers boilerplate but hides barriers/heaps behind a **single logical queue** (no explicit async compute or dedicated copy queue), restricts WGSL atomics to 32-bit integers with a `16 KiB` baseline workgroup storage limit, and lacks native RenderDoc support. **ComputeSharp** speeds up C#/.NET iteration at the cost of hiding root signatures, raw Enhanced Barriers, and multi-queue scheduling. **CUDA** imposes NVIDIA-only lock-in and requires OS-handle external memory/semaphore interop to display frames.
- **Interop guidance:** For both D3D12 and Vulkan, write compute output to an intermediate storage/UAV texture and copy or fullscreen-draw into the swap chain back buffer rather than assuming direct swap chain UAV/storage support.

Full comparison matrix, per-API analysis, and primary-source citations: [gpu-compute-apis.md](../research/gpu-compute-apis.md).
