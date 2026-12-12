# Structural geology: cliffs, overhangs and procedural terrain foundations

**Status:** Agreed design direction; implementation and dependency selection deferred.
**Recorded:** 2026-12-12
**Related:** [Terrain elevation](terrain-elevation.md), [World architecture and environmental restoration](world-architecture-and-environmental-restoration.md), [Future rail logistics](future-rail-logistics.md).

## Motivation

Continuous heightfield terrain has substantially improved the landscape, but a single height at each X/Z position cannot represent a truly vertical discontinuity, an overhang, or stacked surfaces. Introduce natural geological features without discarding the existing efficient heightfield or requiring full volumetric terrain. Cliffs and overhangs are the immediate scope; caves, tunnels, excavation and full procedural world generation are later work. The user particularly favours a generator that can eventually contribute to procedural landscapes.

## Current implementation anchors

As inspected on master on 2026-12-12:
- `src/core/world-terrain.ts` provides `terrainHeight`, `chunkSurface`, and 64 m chunk addressing. Height sampling matches the triangulation.
- `src/contracts/world.ts` defines and validates `WorldLandscape`, including authored elevation chunks and water.
- `src/game/rendering/terrain/landscape-terrain.ts` creates Babylon.js meshes from chunk geometry, converting gameplay metres to presentation centimetres. Ground normals and environmental colours currently rely on heightfield assumptions.
- `src/simulation/physics/world-physics.ts` already streams static Rapier triangle-mesh colliders around relevant actors from the same core chunk surface. Player traversal uses a character controller.
- `src/simulation/factory-placement.ts` and construction helpers validate foundations and clearance. Audit all height-dependent callers, including picking, shoreline/wading, resource placement, logistics, vegetation and save validation.

## Representation choices

| Technique | Role |
| --- | --- |
| Steep heightfield slopes | Cheap approximation; not truly vertical or overhanging. |
| Embedded static rock meshes | First prototype and reusable isolated formations; base terrain must not fill intended free space. |
| Local mesh replacements | Preferred architecture for integrated cliffs and overhangs; omit selected base triangles and stitch unrestricted 3D geometry into the exposed boundary. |
| Horizontal displacement of terrain vertices | Potential procedural detail technique, but introduces overlapping projections and complicates sampling and seams. |
| Full custom mesh terrain | Possible but unnecessary for most of the world. |
| Voxels / signed distance fields | Consider only for future local excavation or caves if needed; not a global requirement. |

Keep three separate layers: base heightfield, structural geology (physical terrain), and environmental scatter/detail. Geology must not be treated as merely decorative scenery. Most chunks should remain ordinary heightfield chunks.

## Chunk integration

Add optional, versioned geological feature data: stable IDs, bounds, mesh or deterministic generation recipe, chunk ownership/references, and optional base-surface exclusion data. Exact contract is deferred. For replacements, retain the upper and lower ground, remove the intervening base triangles, and stitch the replacement faces to matching boundary vertices. Avoid double surfaces, holes, T-junctions and collider seams. Exclusions affect authoritative collision and rendering, not just shader visibility.

Use renderer-independent geometry in gameplay metres; render it in Babylon and create static Rapier colliders from the same geometry or an explicitly validated simplification. Index features by every intersecting chunk, with stable ownership and deduplication when several chunks are resident. Keep relevant collision loaded for players and dynamic actors, including overhangs extending outside the owner chunk. Preserve existing flat fixtures and ordinary heightfield paths.

## Spline-based geological generator

Develop an offline authoring/baking generator initially. A designer draws an open or closed horizontal cliff alignment; the generator samples paired upper/lower boundaries and builds a sequence of 3D cross-section profiles joined into a triangulated surface. The profile can extend outward beyond its base, making real overhangs. Match endpoints and adjoining terrain, cap exposed ends, and validate profile crossings and self-intersections at bends.

Candidate parameters (not approved defaults): cliff height, face angle, undercut depth, rock strata/layer thickness, roughness, crest erosion, talus distribution, profile spacing, seed. Support height/shape variation along the alignment, reproducible noise, and suitable material attributes. Use authored escarpments, terraced cliffs, fractured rock, eroded shelves, ridges and opposing gorge walls as presets. Isolated rock meshes can supplement the generator.

Keep the generation algorithm separate from editor UI and engine rendering so it can later consume procedurally selected cliff alignments, regional elevation/geology and seeded profiles as readily as designer-authored splines. Bake initial maps offline to avoid runtime meshing costs and ensure deterministic geometry; later evaluate bounded chunk generation, seam continuity across independently generated chunks, generator-version identity and persistence. A spline generator is a building block for procedural terrain, not itself a complete terrain/erosion generator.

## Physical queries and industry

Preserve `terrainHeight(x,z)` as a clearly documented base-heightfield sampler (including the distinction that it may describe removed terrain). Introduce explicit physical-surface queries as needed: support below a specified 3D position, ceiling above it, multiple surface hits along a vertical line, and geology-volume intersection. Never silently substitute the topmost height for ground beneath an overhang. Renderer-only raycasts must not decide authoritative gameplay.

Initially allow normal ground placement outside exclusions, with conservative full-volume checks near geology. Allow building beneath overhangs only when supports, machine/port clearance and logistics routing are validated; building on geological shelves and multiple occupancy layers can follow later. Reject placements in removed terrain or intersecting cliff geometry. Audit inclined conveyors, pipes and future railway alignment against actual 3D geometry. Preserve existing factory balance, metre units and grid rules.

## Environmental restoration

Retain the existing horizontal environmental health representation and bounded propagation; no new volumetric simulation. Sample regional health for geological shading and use face orientation/exposure and material to influence its visual expression: soil and ledges can support vegetation, vertical rock can gain moss/lichen, undersides remain relatively bare. Derive normals from actual mesh geometry rather than heightfield gradients. Avoid scattering vegetation into ceilings, voids or unsupported surfaces. Keep authored water levels, identities and quality unchanged; initially keep replacement geometry away from complex shorelines until water and wading queries are audited.

## Phased implementation (not yet authorised)

1. Static geological meshes: load, render and collide with chunk residency. Reshape underlying terrain as necessary; test an isolated overhang.
2. Local mesh replacements: shared exclusion masks, stitched vertical walls and undercuts, seam-safe chunk ownership and consistent queries.
3. Seeded spline/profile generator: offline bake and reusable geological presets; author a representative test region.
4. Surface-aware construction, picking, logistics and restoration visuals, with explicit support/clearance semantics.
5. Later civil engineering and player-directed terrain modification; bridges, railway cuttings and ramps remain separately scoped.
6. Later caves/tunnels and any local volumetric representation, only if justified by gameplay.

## Validation

Use a small geological test region containing a vertical cliff, undercut face, terraced plateau and a walkable overhang. Test no ghost collision in removed geometry, no gaps at mesh/chunk joins, stable capsule movement under shelves and alongside cliffs, upper/lower support distinction, chunk load/unload with spanning features, correct render/physics scale and normals, valid foundations and clearance rejection, deterministic generation and save/load identity, health updates and vegetation suitability. Retain flat and ordinary terrain regression fixtures. Profile geometry size, draw calls, physics mesh memory, query cost and streaming stalls on browser hardware. Keep full gameplay and expensive browser/performance diagnostics local/manual in accordance with AGENTS.md; use focused unit and bounded integration tests in CI.

## Deferred decisions

Exact mesh format, collision simplification, generator algorithm and third-party dependencies; authoring UI; allowed cliff construction rules; terrain editing, erosion simulation, water interaction, caves/tunnels, procedural world layout and runtime generation. Research existing tools and libraries before selecting an implementation. No implementation or dependency change is part of this record.
