# Arena

An interactive falling-sand physics sandbox focused on learning low-level simulation, resource management, and configurable CPU/GPU execution on Windows.

## Language

**Sandbox**:
An interactive simulation environment where the user introduces and observes **Elements** without win/lose conditions, levels, or gameplay objectives.
_Avoid_: Level, match, combat arena

**Element**:
A distinct physical material type (initially empty, sand, water, gas, or wall) whose behavior comes from its **Archetype** and whose physical properties, such as density, distinguish it from other **Elements** of the same **Archetype**.
_Avoid_: Block, tile, item

**Cell**:
A single discrete slot of a **World**, arranged by its **Lattice**, that holds at most one **Element** (or empty space) along with its local per-slot state.
_Avoid_: Voxel, sprite

**Archetype**:
One of a small, closed set of movement behaviors (void, powder, liquid, gas, static) that an **Element** follows; a new **Element** reuses an **Archetype**, while a new kind of behavior needs a new **Archetype**.
_Avoid_: Element type, material class, behavior script

**Empty**:
The **Element** that fills a **Cell** holding no material; it follows the void **Archetype**, never moves on its own, and is only displaced, and it has a density so that gases rise through it.
_Avoid_: Air, nothing, null

**Wall**:
The immovable **Element** of the static **Archetype** that the edges of every **World** behave as; other static **Elements** may exist and differ from it only in appearance.
_Avoid_: Stone, solid, border

**Simulation Backend**:
An interchangeable execution strategy (CPU, GPU, or hybrid) that owns a **World**'s live **Cells** and advances them one **Tick** at a time; a hybrid backend splits the **World** into fixed bands, some advanced on the CPU and the rest on the GPU.
_Avoid_: Renderer, engine mode

**Renderer**:
The single display stage, shared by every **Simulation Backend**, that draws a **World**'s **Cells** to the screen; it never advances the simulation.
_Avoid_: Backend, display backend

**Snapshot**:
The complete state of a **World** taken between two **Ticks**, enough for any **Simulation Backend** to continue it as if nothing had changed.
_Avoid_: Save, dump, copy

**Tick**:
A single discrete advancement of the physical simulation across active **Cells**, decoupled from the display frame rate.
_Avoid_: Frame, draw call

**Sub-step**:
One of a fixed number of passes within a **Tick**, during which any **Element** falls or rises at most one **Cell**, while a fluid may travel several **Cells** sideways.
_Avoid_: Iteration, pass, micro-tick

**Flow Direction**:
The left or right way a fluid **Element** keeps moving laterally, stored in its **Cell**'s state and reversed when that way is blocked; it lets water level under the canonical block model.
_Avoid_: Velocity, momentum, heading

**Rest**:
The condition of a fluid **Cell** at the surface that has stopped moving laterally after reversing its **Flow Direction** a few times without falling; any vertical move, or its own **Element** arriving above it (below, for a gas), ends it; a resting **Cell** is not the same as a sleeping chunk.
_Avoid_: Sleep, frozen, settled

**Command**:
An external change to a **World**, such as a brush stroke, scheduled for a specific **Tick** and applied at its start.
_Avoid_: Event, input, action

**Brush**:
The tool that turns a user's stroke into **Commands** that write one **Element** (or **Empty**) into a shape of a given size; what it will write is shown before it is applied.
_Avoid_: Pencil, stamp, tool

**Transition**:
A declared rule that turns one **Element** into another, such as a phase change; besides **Commands**, it is the only way the amount of an **Element** in a **World** may change.
_Avoid_: Reaction, conversion, mutation

**World**:
One concrete grid of **Cells** inside the **Sandbox**, whose **Lattice**, dimensions, and **Cell Size** are fixed when it is created.
_Avoid_: Level, map, scene

**Lattice**:
The geometric arrangement of a **World**'s **Cells**, either square or hexagonal, which determines which **Cells** are neighbors.
_Avoid_: Grid mode, topology, neighborhood

**Cell Size**:
The whole number of screen pixels spanned by the side of one **Cell** before any **Zoom**; at 1, one **Cell** is one pixel.
_Avoid_: Unit, scale, hex footprint

**Zoom**:
A purely visual magnification of the view onto a **World** that never changes any **Cell**.
_Avoid_: Scale, Cell Size
