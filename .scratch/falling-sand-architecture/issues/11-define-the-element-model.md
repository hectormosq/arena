# Define the Element Model

Type: grilling
Status: open

## Question

What exactly is an **Element**, so that new materials (for example mercury, a very dense liquid) are added as data, and later phases (temperature, **Transitions**, momentum) extend it without a redesign? Decide which fields the `const` **Element** table row holds (id, name, **Archetype**, density, `slide`/`disperse`/`sink`/`flow`, color and shade range, flags), what belongs to the **Archetype** versus the **Element**, how ids are assigned and versioned (the table hash from ADR-0005), how density interacts across **Archetypes** (sand vs. mercury), the limits on the number of **Elements** (`element: u8`), and which fields are reserved for later phases. Refer to ADR-0003 and ADR-0005.
