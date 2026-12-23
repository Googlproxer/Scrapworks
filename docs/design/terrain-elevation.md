# Terrain elevation and terrain-aware industry

**Status:** Milestones A and B (terrain elevation and elevation-aware industry) are implemented; see [world architecture](world-architecture-and-environmental-restoration.md#9-delivery-sequence). Terrain engineering and vertical conveyor lifts remain future work. The text below is the original design record.

**Recorded:** 2026-12-04

**Related:** [Long-range rail logistics and civil engineering](future-rail-logistics.md)

## Motivation

The flat prototype world provides a useful baseline for validating factory systems but offers little geographical variety. Continuous elevation should make the landscape more interesting to explore and make the location and layout of factories a meaningful decision. It should feel like a landscape that existed before the player arrived, rather than a construction board decorated with terrain.

The proposed 1 m construction grid and irregular machinery footprints are a separate change. Terrain elevation must remain independently scoped and must not require the grid change to be implemented in the same work item. The two systems should be compatible: the grid provides predictable horizontal placement, while terrain provides geographical constraints.

## Design goals

- Introduce rolling terrain, natural slopes, plateaus, valleys, ridges and water basins.
- Retain generous, accessible areas for industrial development; geography should influence building rather than dominate it.
- Encourage regional factory districts connected by infrastructure.
- Keep grid-based construction predictable on a continuous surface.
- Preserve existing production, environmental restoration and logistics balance unless separately reviewed.
- Establish a foundation for later land preparation, rail logistics, bridges and tunnels without implementing those systems prematurely.

## 1. Landscape design

Use continuous heightfield terrain rather than a stepped or voxel-style surface. A heightfield represents one ground elevation for each horizontal position; sample it using a documented interpolation rule shared by rendering and gameplay.

Prefer gently undulating land with occasional more pronounced features:

| Feature | Intended role |
| --- | --- |
| Rolling hills | Visual variety and modest changes in traversal and construction elevation. |
| Natural plateaus | Large, reasonably level areas for production complexes and expansion. |
| Valleys and basins | Water bodies, natural corridors and lower industrial districts. |
| Rocky ridges and outcrops | Distinct landmarks, potential deposit locations and meaningful route constraints. |
| Steeper slopes and cliffs | Occasional barriers that encourage route planning or later engineering solutions. |

Provide a generous, connected starting area near essential resources. Ensure players can reach important early-game locations and suitable factory sites without advanced engineering. Evaluate landscape composition, camera visibility and the continuity of walkable routes, not simply the percentage of flat cells.

The visual style should remain consistent with Scrapworks' stylised, flat-painted environment. Restoration can make vegetation and environmental health changes visible across the new landscape; elevation itself need not change restoration mechanics.

## 2. Experimental tuning values

These are starting hypotheses for a small test map, not approved global limits.

| Parameter | Initial candidate |
| --- | --- |
| Typical local hill relief | 2–5 m |
| Larger elevation changes | 6–12 m |
| Preferred construction slope | 0–5° |
| Maximum automatic foundation slope | 10° |
| Maximum automatic foundation adjustment | 0.5 m |
| Maximum walking slope | 35–40° |
| Maximum conveyor incline | 30° |
| Buildable land target | Approximately 70–80% of land area |

Interpret buildability as an indicative planning metric, not a universal guarantee for every machinery footprint. Test representative small and large machines. The slope limit and maximum foundation adjustment are independent constraints: satisfying one does not waive the other. Tune relief relative to the actual map size, camera, player scale and logistics distances; a small prototype map may need substantially gentler relief.

Use physical metres for distances and height differences. Distinguish angle in degrees from percentage grade (rise divided by horizontal run, multiplied by 100).

## 3. Player movement and camera

- Follow the actual terrain surface continuously, with the character remaining upright.
- Preserve the existing movement and sprint controls and their intended speeds. Define explicitly whether speed is measured along the surface or in the horizontal plane.
- Reject traversal across slopes or drops beyond the allowed limits without allowing tunnelling, clipping or abrupt height snapping.
- Keep slope transitions predictable, including diagonal approaches and movement at terrain boundaries.
- Follow elevation smoothly with the camera; verify visibility near ridges, cliffs and larger machines.
- Treat future access ramps and platform walking surfaces as possible supports separate from natural ground.
- Keep fall damage, climbing stamina, jumping puzzles and similar movement mechanics out of this feature.

## 4. Terrain-aware machine placement

Retain horizontal X/Z grid snapping and quarter-turn yaw. Machines remain level; they should not tilt to match slopes.

Use a hybrid approach:

1. **Flat terrain:** place the machine normally.
2. **Moderate unevenness:** automatically generate or extend supports so the machine sits level on a valid foundation.
3. **Significant slopes:** reject placement with clear feedback. Later terrain preparation may make such sites usable.

Determine a machine's foundation elevation from its occupied/supporting area, not just its anchor or bounding rectangle. Sample sufficient points across the footprint to detect slopes, depressions and protrusions. For irregular machines, respect the actual occupied area and support locations. A large greenhouse may fail the height-variation limit on a slope that can accommodate a small fabricator.

As an initial candidate, select a level foundation high enough to avoid intersecting the ground beneath the machine, then check all support heights and slope limits. Reject excessive gaps, terrain penetration and unsupported configurations rather than automatically producing arbitrarily tall foundations. Final support positions should be data-driven per machine family and validated against its spatial reference.

Keep separate definitions for:

- horizontal construction occupancy;
- foundation elevation and structural supports;
- physical collision and walkable surfaces;
- operational and overhang clearance;
- special terrain requirements.

A placement preview should show the level machine at its proposed elevation, required supports and invalid terrain locations. The authoritative simulation must validate the same geometry. Upgrading a machine must preserve its footprint, foundation elevation and connection coordinates.

### Special machinery

Extractors must retain their resource attachment point, including the vertical relationship between the drill and deposit. Water pumps and water returns must remain tied to valid shoreline intake/discharge positions and actual water surface elevations. Wind turbine rotor clearance and solar panel overhangs should remain distinct from their ground footprint.

## 5. Elevation-aware industry

### Conveyors

Use horizontal, ascending and descending sections with adjustable supports. Keep the repeatable, minimal-ground-contact visual language from the approved conveyor concepts.

- Connections must agree in horizontal position and facing direction. Straight belts slope to meet their neighbours. Corner belts, sorters and machines stay level, and bridge the step between neighbouring foundations (up to 0.5 m).
- Enforce a maximum gradient and reject routes that intersect terrain or incompatible machinery.
- Use actual three-dimensional path length when calculating physical transport speed or transit duration; preserve intended throughput independently.
- Keep sloped bends and transitions predictable. Prototype the simplest viable supported section types before adding more elaborate routing.
- Steep vertical lifts remain a separate future logistics feature.

### Pipes and power

Pipes can follow elevation changes using suitable supports and fittings. Do not introduce pumping-head, pressure or gravity-flow simulation in this feature. Existing fluid capacities, flow rules, source attribution and water quality must remain intact.

Power connections should use actual three-dimensional terminal coordinates. Audit cable reach and rendering against their physical distance; preserve power-network behaviour.

### Foundations and access

Automatically generated short foundations are primarily a usability feature. Larger constructed platforms, retaining walls and engineered access ramps can be developed separately. Any traversable support surface must agree with authoritative player collision rather than being purely visual.

## 6. Environmental systems and regional factories

A varied landscape encourages a factory to develop into several districts: a main production plateau, extraction sites near resource outcrops, a shoreline water-processing area and renewable infrastructure on exposed terrain. Logistics joins these areas together.

Future experiments could include better wind generation on exposed ridges or terrain-related pollution effects. Such modifiers are not part of the initial elevation change; do not change production or environmental balance merely because elevation data exists.

Water bodies should have level water surfaces appropriate to their basins, not visually follow the terrain heightfield. Define water surface elevation separately from ground/basin elevation. Preserve authored shorelines and existing water source identities, volumes and gameplay rules unless a separate world-design decision changes them. Do not introduce hydrological simulation, dynamic flooding or terrain-dependent water capacity as an incidental consequence of elevation.

## 7. Architectural direction

- Separate terrain height sampling from construction and environmental grid resolution.
- Use an authoritative terrain representation, with consistent interpolation, coordinate conventions, boundaries and slope queries for gameplay and rendering.
- Preserve a flat-height fixture so existing gameplay can be regression-tested independently of terrain variation.
- Model ground-relative placement separately from absolute world-space elevation; an existing machine should not silently move when ground heights later change.
- Store and transform machine ports in three-dimensional world coordinates.
- Keep current construction occupancy rules straightforward. Do not implement layered occupancy now, but avoid making a single X/Z occupancy map the only possible representation of all future infrastructure.
- Use a data layout that can eventually support local terrain edits and bounded updates. Actual editing, chunk invalidation and topology changes are deferred until needed.
- A heightfield cannot represent a tunnel void or overhang at the same horizontal coordinate. Future tunnels will need separate geometry, portals and collision/visibility rules; no volumetric terrain system is required today.
- Preserve the existing separation of renderer and authoritative simulation. Do not rely on visual mesh raycasts as the sole source of gameplay terrain height.
- Audit world authoring, terrain and decoration placement, deposits, obstacles, player spawn, physics, camera, water surfaces, saves and test fixtures for flat-ground assumptions.

The exact implementation should follow the active repository architecture. Prior repository inspection found a TypeScript prototype with flat-world assumptions, while other project work refers to Unity. Verify the target branch/runtime before applying engine-specific changes.

## 8. Suggested development sequence

### Milestone A: Terrain elevation

Introduce authored continuous height data, height sampling, visual terrain, grounding, movement and traversal slope rules, camera elevation, placement of world objects and level water surfaces. Establish a flat regression fixture and a varied test map. Existing construction must continue to function; if slope-adjusted machinery is deferred, allow placement only on sufficiently flat ground during this milestone.

### Milestone B: Elevation-aware industry

Add level foundations, full-footprint terrain validation, elevation-aware ports, supported inclined conveyors and pipe/power presentation. Update collision, construction previews, special machines, save validation and regression tests. Evaluate compact and distributed factory layouts on the varied test map.

### Later: Terrain engineering

Introduce player-directed land preparation as a separate feature. See the [future rail logistics and civil engineering design](future-rail-logistics.md) for the proposed long-term progression. No terrain editing, railways, bridges or tunnels are required for Milestones A or B.

## 9. Validation targets

- The same terrain location returns consistent elevation to rendering and simulation.
- Flat-world baseline gameplay remains functional, including movement, construction, extraction, transport, water and restoration.
- Player traversal is stable on gentle slopes and consistently blocked at excessive slopes or drops.
- Spawn, deposits, obstacles and decorative assets are grounded appropriately; no unintended floating or clipping.
- Water surfaces remain level and shoreline machines connect at valid elevations.
- Machines remain level, with predictable support heights; over-limit slopes reject placement without consuming inventory.
- Larger and irregular machine footprints receive correct terrain validation across their complete support area.
- Material, fluid and power connection geometry remains consistent after rotation and at different elevations.
- Conveyor gradients are enforced and transport speed/throughput remain intentional.
- Save/load retains or deterministically reconstructs terrain identity, machine elevations and infrastructure connections. Follow the existing versioned map/save compatibility policy rather than silently migrating incompatible worlds.
- A representative player can reach resources, build a functional factory, and expand without needing terrain engineering.
- Profile terrain rendering, height queries, movement and construction previews against a comparable flat baseline.

## 10. Deferred decisions

- Final map relief, slope thresholds and buildable-land targets.
- Heightfield sampling resolution, authoring workflow and storage format.
- Exact support geometry, foundation cost and access rules.
- Conveyor slope piece selection and transition geometry.
- Terrain modification mechanics, costs, research and persistence.
- Rail alignment, gradients, curves and train simulation.
- Bridge, tunnel and stacked-infrastructure rules.

These decisions require prototyping or a separate design review. The purpose of this record is to retain the agreed direction without expanding the current modular-grid work or authorising future systems prematurely.
