# Standalone world authoring and Terrain Lab

**Status:** Partly implemented. [Terrain Lab](https://github.com/Googlproxer/Terrain-Lab) is a separate repository, and its terrain, lakes and layouts import into Scrapworks through the [terrain importer](../../tools/world/README.md); the active map, Release Basin, was made this way. Exporting ecology masks and cliff geometry into the game remains future work. The text below is the original design record.
**Recorded:** 2026-12-12
**Related:** [Structural geology](structural-geology.md), [Terrain elevation](terrain-elevation.md), [World architecture and environmental restoration](world-architecture-and-environmental-restoration.md), [Future rail logistics](future-rail-logistics.md).

## Decision

Develop the experimental terrain and world-building tooling as a separate supporting project rather than a directly integrated Scrapworks component. Terrain Lab is a working name, not a final project name. The supporting project should have its own repository, dependencies, development server, tests and release cadence once established.

The purpose is to allow rapid experimentation with geometry libraries, procedural algorithms, ecological authoring and visual diagnostics without rebuilding Scrapworks whenever a generator changes or bringing experimental dependencies into the game. Scrapworks consumes deliberately exported and validated world data; it does not import the authoring tool's runtime or need it installed to play.

This extends the structural geology design: the proposed offline spline/profile generator and other procedural generators belong naturally in the supporting project, while authoritative terrain interpretation, collision residency, placement, restoration and save compatibility remain the responsibility of Scrapworks. The initial handcrafted level remains a valid target; full procedural worlds are a longer-term possibility.

## Responsibilities and boundary

| Supporting world-authoring project | Scrapworks |
| --- | --- |
| Experiment with external libraries and native algorithms | Load a versioned, validated world definition and assets |
| Author or generate regional geography, terrain and geological features | Render terrain and stream physical collision using authoritative game-space geometry |
| Design ecological potential, vegetation distribution and regional composition | Simulate environmental health and reveal vegetation according to restoration |
| Preview and compare generation recipes, seeds and diagnostics | Enforce construction, movement, logistics and resource rules |
| Bake and export deterministic artefacts with provenance | Own gameplay saves, world identity and compatibility |
| Validate export topology, seams and data constraints | Independently validate imported data and reject unsupported versions |

No live dependency on the supporting project, automatic regeneration of the active game world, or mandatory game rebuild on every authoring-tool update. A deliberate export/import is the integration point. Importing a changed map may still require the existing game asset packaging/build process; hot-swapping game maps is not implied by this decision. Keep the existing Babylon.js Editor scene ownership and asset provenance conventions intact until an explicit integration workflow is agreed.

## Modular generation pipeline

Both designer-authored constraints and future seeded regional geography should feed the same independent generation stages:

1. Regional planner: starting areas, expansion districts, natural corridors, plateaus, valleys and major geographical constraints.
2. Landscape generator: heightfield, ridges, slopes and optional erosion.
3. Structural geology generator: cliffs, rock shelves, overhangs, outcrops, terrain exclusions and replacement meshes.
4. Water authoring: lakes, rivers, wetlands, shorelines and water identities/elevations compatible with the game. Dynamic hydrology is not required.
5. Ecology generator: forest clusters, meadows, biome transitions, vegetation suitability and deterministic placement.
6. Resource planner: authored or generated deposits and salvage locations, with accessible early-game resources.
7. World compiler: validate, stitch geometry, partition data into game-compatible chunks and export.

Generators should have replaceable adapters and neutral inputs/outputs. A library may be useful for one stage but unsuitable for another. Avoid coupling the export schema to any vendor-specific node graph or mesh type. Keep authoring recipes, seeds, editable constraints and tool-specific metadata in the supporting project; export only the data needed by the game plus relevant identity/provenance.

## Latent ecosystem and restoration

Design the potential restored landscape before deciding its visible current state. The starting world can be degraded while still containing static or deterministically derived information about where forests, meadows, shrubs and other natural formations belong.

Candidate ecological inputs:
- Forest potential and target density, including coherent groves and forest boundaries rather than uniformly scattered trees.
- Soil fertility, moisture suitability and biome identity.
- Geology, slope and exposure constraints for vegetation.
- Stable vegetation seeds and optional authored exclusion/placement masks.
- Current environmental health, owned and updated by Scrapworks rather than the authoring tool.

The tool should preview the same landscape at different restoration levels, from barren terrain through grasses and young vegetation to mature forests. Plant candidates and suitability should remain stable across previews, chunk residency, and saves. The eventual game rendering should reveal vegetation based on local restoration progress and potential, respecting construction and physical surface exclusions. Do not pre-bake the current health into immutable vegetation assets. Avoid individual plant simulation, continuously running world-generation algorithms or extra volumetric propagation. Existing bounded environmental health simulation remains the basis; any change to restoration balance or gameplay requires separate review.

## Terrain Lab workbenches

- Landscape: seed, relief, erosion, plateaus, valleys and ridges.
- Geology: spline/profile controls, cliff height, face angle, undercut, strata, roughness, rock formations, and mesh resolution.
- Ecology: forest clustering, density, vegetation types, suitability and biome transitions.
- Restoration: a preview health slider (0–100%), with optional regional health patterns to inspect partial recovery. A preview is not a substitute for simulating actual restoration.
- Diagnostics: wireframe, normals, degenerate triangles, self-intersections, cracks, collision proxies, terrain exclusions, chunk seams, slopes, buildability and export statistics.

Use repeatable fixtures and side-by-side comparisons for alternative generators: an escarpment, an undercut cliff, a walkable overhang, isolated boulders, a terraced plateau, and a region with varied ecological potential. Inspect geometry rather than selecting libraries based solely on attractive demos.

## Research candidates (no dependency selected)

| Candidate | Potential role | Current assessment |
| --- | --- | --- |
| SeedRock | Cliff and rock generation techniques | User observed geometry issues in rock output; cliff mesh appeared reasonable. Investigate topology and whether cliff algorithms can be isolated. |
| TopoTopo | General procedural geometry and world composition, including ecological layout | User sees potential beyond terrain, especially forests and large natural formations. Suitability and maturity not established. |
| LibreTerrain / Hesiod | Landscape authoring, heightfield workflows and potential ecology masks | Suggested research leads only; verify actual capabilities, licensing, export formats and availability before relying on either. |
| Blender / Babylon geometry tools | Offline authoring and native baseline experiments | Existing workflows and capabilities may be useful without adopting a general procedural framework. |
| Houdini Project Pegasus / feature-based terrain research | Algorithmic references | Study cliff extraction, profile construction and geography-first generation; not a commitment to Houdini. |
| Small geometry/noise libraries or custom TypeScript | Focused replaceable algorithms | Establish a lightweight baseline for comparison; select only when justified by tests. |

Neither SeedRock nor TopoTopo has been selected. Evaluate reproducibility, geometry validity, seams, artistic control, ecological suitability, performance, maintenance, licence compatibility, integration complexity and ability to export neutral data. External tool descriptions are preliminary and unverified in the Scrapworks pipeline.

## Export contract and compatibility

Start with the existing Scrapworks world-definition and asset conventions rather than inventing a second gameplay format. Later agree on an explicit versioned interchange or adapter for optional structural geology and ecological potential. A candidate export could include world bounds, grid origin and units, heightfield chunks, geometry and exclusion masks, water sources, deposits, authored spawn/blockers, ecological masks or stable vegetation recipes, and a manifest with format version, seed, generator version and content identity. These are proposed contents, not a frozen schema.

Use gameplay metres and explicit coordinate conventions. Preserve shared boundary vertices and deterministic ownership across chunk borders. Export valid triangle indices, winding, normals and bounded geometry; keep material and collision metadata explicit. Scrapworks should independently validate imports and follow its world/save identity policy. Tool upgrades must not silently alter an existing game map or its saves. Record generated asset provenance and relevant licences.

## Suggested sequence (not authorised for implementation)

1. Establish a standalone experimental project and minimal neutral generator interfaces, with no new Scrapworks dependency.
2. Build an isolated geology/terrain workbench and compare candidates against a native baseline.
3. Add ecological potential and restoration preview authoring; compare stable forest distributions and terrain suitability.
4. Produce a versioned sample export against the actual Scrapworks world schema; validate round-trip data, seams and geometry in isolated fixtures.
5. Separately authorise any required Scrapworks import/runtime changes and test a deliberately imported world.
6. Extend the tool towards regional and full procedural world generation only when useful.

The current action records this direction in Scrapworks documentation only. No new repository, library adoption, implementation, active-world replacement, CI change or runtime dependency is authorised by this record.
