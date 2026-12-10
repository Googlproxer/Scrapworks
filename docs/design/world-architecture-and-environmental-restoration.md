# World architecture and environmental restoration

**Status:** Reclamation Basin implements the world, terrain and machine-restoration portions of this design. Natural recovery, regional objectives and long-range logistics are follow-up work. Tuning values are provisional.

**Recorded:** 2026-12-06

**Related:** [Terrain elevation and terrain-aware industry](terrain-elevation.md) · [Long-range rail logistics and civil engineering](future-rail-logistics.md) · [Restoration catalogue](restoration-catalogue.md) · [Player progression](player-progression.md) · [Milestone 8](../plans/milestone-08-restoration-and-energy-choices.md)

## 1. Context and goals

Scrapworks is a browser-first 3D factory-restoration game with an Angular UI, Babylon.js presentation and a TypeScript simulation worker. Reclamation Basin is the sole live world and spans 512 × 512 m. The original 40 m world is preserved on `codex/flat-world-milestone`. Small flat worlds serve as test fixtures. Reclamation Basin starts a new save lineage, and previous-world saves require the milestone version of the game.

### First playable world

- The Editor Game scene owns the starting valley, East Lake, the northern ridge, the western wreck field and the southeast coal basin. The opening salvage and level construction land sit near the spawn. The lake inlet has a level shoreline work area. Deposits sit on existing ground with dry, gently sloped clearance around their footprints.
- East Lake's bank defines the visible waterline. The player can wade to a depth of 45 cm. Pumps and returns can be installed on dry or shallow ground with suitable foundations. Their attachments can reach 1.5 m ahead of the front port with up to 0.4 m of sideways reach.
- The 1 m construction grid, 2 m elevation lattice and 4 m environmental sampling share world coordinates. A 64 m chunk owns the elevation quads and environmental addresses within its boundaries. Terrain height is piecewise linear across the southwest-to-northeast diagonal. The worker and renderer use the same triangle geometry. Babylon progressively loads the basin's ground and water, nearest patches first. Instanced scatter follows the player in normal play and the camera in Free Cam. Worker collision residency follows the player and physical actors. Factory production stays independent of presentation and collision residency.
- Greenhouses reach 12 m and scrubbers reach 8 m by horizontal sample-centre distance. Coal retains a 6 m Manhattan pollution range. Clean water returns contribute to the receiving lake. Work uses applicable area and preserves separate land and lake health at the same shoreline sample. Worker credits process saved environmental epochs in 2,048-visit slices. If a second epoch is due while one is in flight, the worker drains the current epoch before accepting another gameplay tick.
- New gameplay saves use landscape snapshot version 5. The authored fingerprint covers terrain, shoreline, deposits and spawn. Chunk health and unfinished work survive saves. The save catalogue keeps previous-world revisions available for backup and deletion.

### Expanding the world later

Chunk coordinates, terrain sampling, construction occupancy and environmental addresses are independent of render residency and of the authoring process. Unvisited land has implicit zero health. Environment work depends on contributors and affected samples. A future generator can supply the same chunk data with stable coordinates and source IDs. To support an unbounded world, add chunk acquisition and persistent storage, an origin-rebasing policy for Babylon and Rapier, and a region-based reporting denominator. The finite world still uses explicit edges and packages its authored chunk data in one export. Keep those policies at the world-loading and presentation boundaries as the world grows.

The next world must be large enough to justify geographically distributed factories and eventually long-range freight logistics. Retain the defining transformation from a dead landscape to living ecosystems as industry restores it.

- Author the first main level by hand rather than implementing full procedural world generation.
- Keep simulation contracts compatible with a future procedural world: authoring method must not determine simulation behaviour.
- Ensure untouched world area contributes little or no recurring environmental simulation cost.
- Preserve gradual persistent restoration, local pollution, a coal-free route, recoverability and meaningful industrial investment.
- Keep distant factories operating independently of player location and render visibility.
- Decouple construction, terrain, environmental sampling, technical chunks, ecological regions and presentation.
- Keep terrain grading, trains, bridges and tunnels as deferred features, not prerequisites.

## 2. World scale and handcrafted geography

Initial candidate: a 512 × 512 m playable handcrafted world. Use a 256 × 256 m intermediate development fixture; design interfaces to support several kilometres and eventually procedural maps. These are hypotheses, not final map specifications.

| Square world | Area relative to 40 × 40 m | Intended role |
| --- | ---: | --- |
| 40 m | 1× | Existing regression fixture |
| 256 m | 40.96× | Intermediate development and profiling |
| 512 m | 163.84× | Candidate first main world |
| 1,024 m | 655.36× | Larger world/rail experiments |
| 2,048 m | 2,621.44× | Future scale stress test |

Author geographically meaningful regions rather than uniformly scattering resources. A starting valley should contain accessible early salvage, water and adequate level building land, with a connected route to basic automation. More specialised and abundant deposits should encourage expansion into other regions without forcing long walks during the opening. Candidate geography includes a northern rocky ridge with ore, coal basin, western salvage field, central production valley, eastern lake basin, southern remote deposits and natural corridors suitable for future rail alignment. These names and positions are illustrative, not a prescribed map.

Progression: local automation → specialised industrial districts → distributed factories and restoration centres → regional logistics. Provide generous building sites, landmarks, connected pedestrian routes and reasonable future freight corridors. Evaluate travel times, camera visibility, route gradients and resource economics in gameplay before finalising the map. Do not assume that a larger map alone makes trains viable.

Babylon.js Editor remains the scene/world-layout authoring owner. Export validated world definitions with stable identities and physical metre coordinates; convert Editor centimetres at the boundary. Handcrafted terrain, resource placements, water bodies, ecological masks, region definitions and spawn locations must be authoritative data, not inferred from decorative meshes.

## 3. Independent spatial layers

| Layer | Candidate resolution | Responsibility |
| --- | --- | --- |
| Construction | 1 m (implemented) | Anchors, irregular occupied footprints, placement and ports |
| Terrain | Continuous interpolated heightfield | Ground elevation, slopes, traversal, foundations |
| Environment | 4 m × 4 m samples | Persistent restoration and pollution |
| Storage/indexing chunks | 64 m × 64 m | Local lookup, sparse state and streaming |
| Ecological regions | Authored arbitrary boundaries | Objectives, terrain identity and area-weighted progress |
| Rendering | Variable detail | Terrain mesh, health textures, vegetation and distant scenery |

Share X/Z world coordinates and explicitly distinguish elevation Y, construction indices, environment indices, chunk keys and region IDs. Define deterministic floor/boundary rules and valid partial edge cells. Support rectangular bounds and world origins without assuming a fixed map size. Do not treat chunks as gameplay regions.

At 4 m environmental spacing, a 512 m square has 16,384 health samples (64 KiB as raw Float32); a 2,048 m square has 262,144 (1 MiB), and a 4,096 m square has 1,048,576 (4 MiB). This is 1/16 of the equivalent 1 m grid. These numbers exclude terrain, indexes, masks, render buffers and save overhead; low storage alone does not guarantee low update cost. A 64 m chunk contains 16 × 16 environmental samples at this candidate resolution.

Use area-normalised restoration budgets (e.g. m² × fractional health), not work per construction cell. A fully restorable 4 m sample represents 16 m²; mixed or partial samples require their actual applicable area. Calibrate rates against the current experience and avoid accidental changes to restoration speed, pollution radius or water volumes when resolutions change.

## 4. Environmental restoration model

### Existing behaviour to preserve and deliberate change

M8 uses persistent 0–100% health for land and water, actual accumulated positive work and local negative pollution, fair sharing at saturation, an expanding Manhattan-ring frontier without a fixed maximum positive radius, and environmental updates every 20 ticks in the 20 Hz worker. Removing a contributor does not itself undo health. The current 100%-of-all-cells objective latches once and permits continued play.

The unbounded machine frontier becomes increasingly expensive to search on a larger world and allows one machine, given enough time, to restore the entire finite map. Replace it with bounded machine influence plus a separately balanced natural recovery process. This is a deliberate future change to the existing catalogue, not an assertion that the current mechanics already work this way.

### A. Bounded machine influence

A greenhouse or other positive contributor has an effective operating range in physical metres. Within its range, prioritise nearby unmet restoration before extending outward, retaining the visible growth of the existing frontier. Use stable world-space distance ordering (initial candidate: horizontal distance; choose and document metric before implementation). Respect applicable land/water and terrain constraints. Do not reach outside maximum range simply because all nearby samples are saturated.

Illustrative five-stage greenhouse range candidates (geometric circular coverage before exclusions, overlap or boundaries):

| Stage | Maximum radius | Potential coverage |
| --- | ---: | ---: |
| 1 | 12 m | 452 m² |
| 2 | 20 m | 1,257 m² |
| 3 | 32 m | 3,217 m² |
| 4 | 48 m | 7,238 m² |
| 5 | 64 m | 12,868 m² |

Range and restoration throughput are independent upgrade characteristics. Larger coverage is not instant restoration. Stage numbers and capacities require separate balance work and must fit the approved five-stage machinery progression. Other contributors (including renewable equipment, scrubbers and water returns) need their own applicability, range and budget rules; do not apply the greenhouse table to all equipment.

Use actual supplied operating work, water and power and actual emissions. Preserve positive/negative cancellation before health clamping and fair redistribution of genuinely unused work among overlapping contributors. Do not duplicate overflow, lose valid work owing to processing delays, or silently bank limitless work while a machine is fully saturated. Specify saturation/idle behaviour explicitly. Local pollution continues to damage health, and positive restoration can fully counteract it.

Index source coverage and unsaturated candidates within bounded ranges; do not repeatedly search the entire map or all fully restored interior samples. Saturated regions become eligible again if pollution or other valid changes reduce health.

### B. Natural ecological propagation

Healthy land can slowly improve neighbouring damaged land, making greenhouses seeds of ecological recovery rather than the sole source of restoration for every square metre. Start with a simple local neighbour rule, require a sufficiently healthy source, use a much slower rate than direct machine work, and apply ecological suitability and pollution constraints. Propagation crosses chunk boundaries by explicit neighbour activation.

Natural recovery alone should not automatically reach full health across the entire planet. Candidate safeguards: a passive health ceiling below 100%, a donor eligibility threshold above that ceiling (prevents self-sustaining propagation chains), or a finite ecological reach from actively restored areas. Prototype and choose the rule explicitly: a ceiling alone does not prevent indefinite spread if passively restored cells can become donors. A practical starting hypothesis is a passive ceiling plus a higher donor threshold so industry establishes additional seeds for further expansion. Passive recovery never lowers an already healthier sample. Removing a machine does not itself erase restored health.

Natural recovery is an independent, bounded-rate process, not free duplicated machine work. Maintain the need for regional restoration infrastructure. Natural recovery parameters, neighbourhood topology, donor thresholds, pollution interaction and coverage limits are balance decisions; preserve the original machine-only model until the bounded replacement has been validated.

### C. Terrain-dependent ecological potential

Use inexpensive authored or precomputed environmental properties: terrain class, slope/elevation, proximity to water, ecological potential and relevant construction coverage. No fluid simulation, soil chemistry or wind dispersal required.

| Terrain | Candidate ecological response |
| --- | --- |
| Lowland valley | High suitability; faster natural recovery and broad grassland |
| Lake/shoreline | Water quality supports surrounding vegetation; water processing remains meaningful |
| Rocky highland | Slower natural recovery, sparse vegetation and exposed rock even at full health |
| Contaminated wasteland | Poor passive recovery until supported by dedicated restoration infrastructure |

Health is ecological condition relative to terrain potential, not vegetation coverage. A healthy rocky ridge remains rocky. Do not inadvertently make the completion objective unreachable by lowering a terrain type's maximum attainable health; use recovery rates, visuals and passive limits instead unless an explicit objective rule says otherwise. Keep these modifiers out of the initial elevation-only implementation.

Preserve connected water-source IDs, water quality, source-attributed volume/consumption/return accounting, rain-led refill, treatment and shoreline connections. Water volume must use authored capacity or physical water area, not the count of newly resampled health cells. Handle mixed land/water samples using separate applicable masks/state or equivalent sub-area representation so smoothing cannot create fictitious water or transfer land health into water health. Shoreline coupling is a later explicit rule, not automatic hydrology.

## 5. Scalable simulation and storage

Use chunk-based sparse state plus an active environmental frontier. Maintain authoritative state in the existing deterministic TypeScript worker; Angular presents UI and Babylon renders. Never advance authoritative health in presentation code.

| Chunk condition | Environmental work |
| --- | --- |
| Untouched/default | No mutable health allocation or recurring environmental scan |
| Active recovery frontier | Periodic updates of relevant samples |
| Active pollution or mixed influence | Periodic signed updates |
| Uniform restored/stable | Compact uniform value or implicit state; no recurring health update |
| Mixed but stable | Retain detailed state, sleep until relevant change |

Store default health implicitly (initially zero unless authored otherwise); use compact uniform states when valid and allocate dense per-chunk arrays only when necessary. A chunk's simulation activity, health encoding, rendering residency and factory activity are independent. Stable chunks must wake on new/changed contributor coverage, emissions, natural propagation eligibility, relevant water/terrain changes or other legitimate invalidation. Do not sleep a chunk with pending influence or time-dependent work. Use neighbour halos or shared boundary lookups with one authoritative owner per sample; boundary processing must never duplicate contributions.

Index machines and their bounded influence footprints spatially. Process active or dirty chunks/samples, not every world cell. Stable interiors need no repeated frontier scan. Maintain regional and global area-weighted summaries incrementally from health deltas, including implicit baseline areas, rather than scanning the map for every UI publication. Dynamic ecology may still scale with the number of changing samples and active contributors; it is not constant cost when the actively restored world itself grows.

### Timing, fairness and backlog

| System | Initial cadence candidate |
| --- | --- |
| Movement, production, local logistics | Existing deterministic worker cadence |
| Direct environmental work | Existing 1-second cadence |
| Natural ecological recovery | 5–15 seconds |
| Stable chunks | Event-driven wake-up |
| Vegetation/health texture refresh | Dirty state or meaningful visual change |

Add a deterministic work-unit budget and fair scheduling to avoid spikes and starvation; do not base authoritative outcomes on real elapsed CPU milliseconds, render visibility or player proximity. Preserve phase-start signed influences and remaining work in a resumable update epoch (or equivalent deterministic contract). Define how contributor changes interleave with deferred epochs; avoid double counting or repeatedly charging resources. Queues must preserve work and fairness across ticks and saves, but backlog growth must be monitored and bounded by a documented overload strategy rather than silently dropping work. Profile update latency as well as computation time.

Remote factories, transport, water and environmental work continue while the game simulation is running, including when outside the rendered area. This is not a commitment to progress while the game is closed; preserve the existing no-offline-advance save semantics. World-size scalability and large-factory/logistics scalability are distinct performance problems; audit the latter separately.

### World and save contracts

Keep authored WorldDefinition, simulation-owned WorldState and renderer GameState distinct. Use stable world/chunk/entity/source identifiers and versioned world definitions. Persist health encoding, active-frontier state or sufficient deterministic reconstruction inputs, pending epoch budgets, fairness cursors, environmental cadence, weather/PRNG, source quality and water accounting, region checkpoint latches and terrain identity. Rebuild spatial indexes and visual buffers on load. Preserve deterministic same-world continuation and explicit incompatible-map rejection; do not promise old-map save migration or silently reinterpret health at another resolution. Retain existing backups.

## 6. Terrain elevation integration

Follow [terrain elevation](terrain-elevation.md): authoritative continuous heightfield sampling independent of construction/environment resolution, consistent interpolation, movement and placement rules, level foundations, 3D ports and level water surfaces. Retain the flat fixture. Keep the earlier terrain/elevation-aware industry milestones and separate engineering scope.

Expose shared world-space queries for ground height, slope, terrain class, water/shoreline membership, ecological potential and relevant occupancy. Author or precompute static ecological metadata. Future grading invalidates only affected terrain, environment samples, neighbouring boundaries and relevant infrastructure; do not silently move machines, change source volumes or erase restored health. Exact editing effects require a later design review.

Use height and terrain type initially for landscape composition, grounding and future ecological suitability. Do not accidentally introduce slope-dependent pollution, wind generation balance, pumping head, flooding, river flow or terrain editing. Future rail geometry may use continuous alignments and absolute elevations; reserve interfaces without implementing rail graphs or volumetric terrain.

## 7. Rendering and visible recovery

Extend existing layered terrain and deterministic scatter rather than regenerating all terrain meshes when health changes. Interpolate environmental samples for smooth ground colour transitions with consistent chunk-border sampling and appropriate land/water masking. Publish dirty chunks/rectangles instead of full-world health snapshots on every update. Use deterministic vegetation candidate placement, stable seeds, health-driven growth/density and terrain-specific palettes. Avoid visual flicker and full scatter regeneration. Mask machine footprints and other excluded areas; rendering must not change authoritative health.

Illustrative visual bands:
- 0–20% barren: dry soil, exposed rocks, desaturated colour.
- 20–40% recovering: early grass patches, soil colour change.
- 40–70% established: groundcover and shrubs.
- 70–100% flourishing: mature vegetation appropriate to terrain class (not universal grass or forest).

Use chunked rendering, mesh/texture LOD, instanced scatter and simplified/omitted distant small vegetation. Keep memory, GPU uploads, draw calls and streaming latency measurable. A player looking down from a ridge should see the contrast between restored and unrestored districts across the landscape.

## 8. Regional progression and objectives

Retain the original 40 m all-cell completion milestone for regression purposes. For the main handcrafted world, use named ecological regions with meaningful restoration milestones, overall finite-world health and optional full-restoration completion. Do not require chasing isolated last pixels as the only way to progress. Keep achievement latches distinct from current health, which can decrease under pollution.

Calculate current regional health as sum of health × applicable restorable area divided by total applicable restorable area. Include untouched areas in the denominator; account for partial cells and explicit land/water eligibility. Avoid averaging unequal-sized regions equally or silently omitting unloaded chunks. Show current health and area/coverage, and explain thresholds and exceptions. Define region membership, industrial footprint treatment, water inclusion, thresholds and completion criteria before implementing the objective. Regional objectives are independent of technical chunk boundaries.

A future infinite procedural world cannot have a meaningful percentage of the entire infinite world; use finite defined regions or explicitly labelled explored/claimed area metrics instead.

## 9. Delivery sequence

Phase numbers retain the original discussion's sequence. Each phase should be separately scoped and validated. This is a future roadmap, not permission to begin all phases or modify current milestone status.

| Phase | Status | Scope / exit condition |
| --- | --- | --- |
| 1. Modular construction grid | Implemented | Existing 1 m grid, variable footprints and ports; preserve it, do not redo. |
| 2. World architecture | Implemented for the finite world | Independent spatial layers, chunk addresses and versioned world identity. |
| 3. Terrain elevation | Implemented | Worker grounding, terrain-aware construction, level water and inclined transport on the shared surface. |
| 4. Environmental refactor | Implemented | Area-based health, bounded work, sparse chunks and resumable scheduling. |
| 5. Handcrafted world expansion | Reclamation Basin | 512 m playable world with distributed resources and distance-based presentation residency. The 256 m scale fixture remains available for environmental profiling. |
| 6. Ecological recovery | Proposed | Add slow bounded passive recovery and explicit ecological properties; validate industry remains necessary. |
| 7. Regional objectives | Proposed | Regional health summaries, milestones, overlays and optional full finite-world recovery. |
| 8. Long-range logistics | Deferred | Freight stations, trains and separate terrain-engineering design; bridges/tunnels later. |

World architecture can prepare independent interfaces before elevation; do not introduce speculative systems. Keep initial terrain changes free of ecology balance adjustments. Prototype bounded restoration and measure costs before investing in the full handcrafted map. Use separate balance review for rates, ranges, cell spacing, natural recovery and objective thresholds.

## 10. Validation and performance

Extend the existing local-only tools/restoration-bench.ts with equivalent active layouts on progressively larger otherwise untouched maps (40, 256, 512, 1,024, 2,048 and optionally 4,096 m). Compare environmental processing separately from load, rendering, serialization and factory simulation. Measure mean and tail worker-update durations, active chunks/samples, contributor candidates, dirty publications, backlog age/size, memory and save size. Define device-specific budgets after measurement; the key scaling criterion is negligible recurring environmental cost from additional untouched land. Stress growing active frontiers and many overlapping sources separately. Do not claim performance targets have been achieved until measured.

Required regression cases:
- Same active layout on different world sizes produces equivalent local health, work consumption and emissions where boundaries do not intervene.
- Area-normalised rates remain intentional across resolutions; baseline fixture reproduces approved behaviour or documents deliberate balance changes.
- Bounded expansion saturates near samples before spending eligible excess farther away; no work beyond range.
- Overlapping contributors, simultaneous pollution, fair saturation sharing, removal persistence, saturation/idle behaviour and reactivation after damage.
- Cross-chunk propagation, corner and partial-edge samples, sparse/default/uniform state equivalence, deterministic boundary ownership.
- Natural recovery eligibility, ceiling, reach, pollution and inability to trivially restore the whole planet to full health.
- Remote facilities continue operating when chunks are invisible; camera/streaming changes do not affect authoritative outcomes.
- Water-body identity, volume, quality, clean-water treatment bypass and exact source-attributed conservation survive new resolution and boundaries.
- Flat and varied terrain traversal, machine footprints, foundations, ports, water level and resource placement remain correct.
- Exact save/load continuation mid-frontier and mid-budget epoch, including weather, water, factory state, regional totals and checkpoint latches; reject incompatible world identities safely.
- Regional summaries match a reference full scan; untouched land and partial areas count correctly.
- Smooth health textures, vegetation stability, terrain seams, memory and renderer streaming on representative browser hardware.
- Earned opening, expansion and restoration remain accessible without coal and without a fail state.

Keep full gameplay routes, restoration benchmarks and expensive real-renderer diagnostics local/manual as required by AGENTS.md. Use focused unit/component and bounded integration fixtures for CI. Run `node tools/restoration-bench.ts --scales` to compare the same work on five world sizes. The first Ryzen 9 7900X3D run processed exactly 87,977 visits across 700 epochs at every size from 40 to 2,048 m and produced the same 39 nonzero samples. Per-epoch p95 ranged from 0.05 to 0.12 ms in that isolated Node diagnostic. Browser frame time and large factory throughput require separate measurements.

## 11. Deferred decisions and non-goals

Deferred: full procedural generation, dynamic rivers/flooding/hydrology, wind-driven pollution, biome migration, individual plant simulation, detailed soil chemistry, advanced terrain modification, rail construction and scheduling, bridges, tunnels and stacked infrastructure. A handcrafted level may use authored ecological data without creating a procedural ecosystem.

Open decisions: final map dimensions and travel times; world authoring/export and chunk streaming format; environmental grid and chunk size; stage-specific machine influence and work rates; passive rule/thresholds and maximum reach; biome properties; construction coverage treatment; region boundaries and completion criteria; worker/render budgets and save migration policy for changed worlds. All numeric examples in this record are provisional except existing implemented facts and calculated comparisons.

**Design principle:** The player builds factories to restore ecosystems, rather than requiring factories to directly restore every metre of terrain. Industrial activity establishes viable local recovery; nature fills suitable gaps; regional logistics connects distributed production, water treatment and restoration facilities. The world should become visibly alive without requiring perpetual computation across untouched or stable land.
