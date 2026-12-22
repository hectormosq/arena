# Bring Isolated Fluid Cells to Rest

Type: grilling
Status: open

## Question

With **Flow Direction** (ADR-0003 amendment), a fluid **Cell** on a surface row that has no fluid neighbors on its row bounces left and right forever. It looks wrong, and it keeps its chunk awake, so sleeping never kicks in. Which deterministic, integer-only, `state`-bit rule brings such a **Cell** to rest, without bringing back the leveling stall that **Flow Direction** fixed? Candidates: clear the direction after N reversals (a counter in `state`), stop when the **Cell** has no fluid of its own kind in its block row, or a minimal adhesion to solids. Velocity and capillarity as forces stay out of the MVP. Check the chosen rule against the [prototype](https://github.com/hectormosq/arena/blob/prototype/09-element-rules/.scratch/falling-sand-architecture/prototypes/09-element-rules-on-lattices.prototype.html): leveling time, hex bias, and whether the grid becomes static.
