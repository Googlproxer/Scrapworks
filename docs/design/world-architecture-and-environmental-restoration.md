# World architecture and environmental restoration

**Phase 6 implemented · 12 December 2026. Map status updated 22 December 2026.**

The active map is now **Release Basin**, 1,024 × 1,024 m with three lakes, made in [Terrain Lab](standalone-world-authoring.md). It uses the systems described here. Descriptions of Reclamation Basin below, including its geography and size, record the 512 m map these systems were built on.

Reclamation Basin supports persistent industrial and natural restoration. Regional objectives and long-range logistics remain future work. The [restoration catalogue](restoration-catalogue.md) records the active balance.

Originally recorded 6 December 2026.

**Related:** [Terrain elevation and terrain-aware industry](terrain-elevation.md) · [Long-range rail logistics and civil engineering](future-rail-logistics.md) · [Restoration catalogue](restoration-catalogue.md) · [Player progression](player-progression.md) · [Milestone 8](../plans/milestone-08-restoration-and-energy-choices.md)

## 1. Context and goals

Scrapworks is a browser-first 3D factory-restoration game with an Angular UI, Babylon.js presentation and a TypeScript simulation worker. Reclamation Basin was the live world when this was written and spans 512 × 512 m. The original 40 m world is preserved on `codex/flat-world-milestone`. Small flat worlds serve as test fixtures. Reclamation Basin starts a new save lineage, and previous-world saves require the milestone version of the game.

### First playable world

- The Editor Game scene owns the starting valley, East Lake, the northern ridge, the western wreck field and the southeast coal basin. The opening salvage and level construction land sit near the spawn. The lake inlet has a level shoreline work area. Deposits sit on existing ground with dry, gently sloped clearance around their footprints.
- East Lake's bank defines the visible waterline. The player can wade to a depth of 45 cm. Pumps and returns can be installed on dry or shallow ground with suitable foundations. Their attachments can reach 1.5 m ahead of the front port with up to 0.4 m of sideways reach.
- The 1 m construction grid, 2 m elevation lattice and 4 m environmental sampling share world coordinates. A 64 m chunk owns the elevation quads and environmental addresses within its boundaries. Terrain height is piecewise linear across the southwest-to-northeast diagonal. The worker and renderer use the same triangle geometry. Babylon progressively loads the basin's ground and water, nearest patches first. Instanced scatter follows the player in normal play and the camera in Free Cam. Worker collision residency follows the player and physical actors. Factory production stays independent of presentation and collision residency.
- Greenhouses reach 16 m, heated greenhouses 24 m, Glasshouses 36 m and scrubbers 8 m by horizontal sample-centre distance. Coal retains a 6 m Manhattan pollution range. Clean water returns contribute to the receiving lake. Work uses applicable area and preserves separate land and lake health at the same shoreline sample. Worker credits process saved environmental epochs in 2,048-visit slices. If a second epoch is due while one is in flight, the worker drains the current epoch before accepting another gameplay tick.
- Land at 80% or higher supports its four immediate neighbours up to 60%. A restored site keeps supporting growth after dismantling. Field Kit → Factory → Local ecology shows the habitat underfoot, its health, the current recovery rate and what is limiting growth.
- New gameplay saves use landscape snapshot version 5. The authored fingerprint covers terrain, shoreline, deposits and spawn. Existing Basin saves resume on the same map. The save catalogue keeps previous-world revisions available for backup and deletion.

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

Reclamation Basin spans 512 × 512 m. The 256 m fixture supports intermediate profiling. Larger synthetic fixtures stress the same local systems across several kilometres.

| Square world | Area relative to 40 × 40 m | Intended role |
| --- | ---: | --- |
| 40 m | 1× | Existing regression fixture |
| 256 m | 40.96× | Intermediate development and profiling |
| 512 m | 163.84× | Reclamation Basin, the previous map |
| 1,024 m | 655.36× | Release Basin, the active map |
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

### From the flat regression world to the Basin

The 40 m flat M8 fixture retains the original expanding Manhattan rings and all-cell completion latch. Reclamation Basin retains persistent 0–100% land and water health, accumulated positive work and emissions, fair sharing at saturation and the 20-tick industrial cadence. Bounded machine reach and a separate passive ceiling keep distant districts dependent on local investment.

### A. Bounded machine influence

A greenhouse or other positive contributor has an effective operating range in physical metres. Within its range, prioritise nearby unmet restoration before extending outward, retaining the visible growth of the existing frontier. Use stable world-space distance ordering (initial candidate: horizontal distance; choose and document metric before implementation). Respect applicable land/water and terrain constraints. Do not reach outside maximum range simply because all nearby samples are saturated.

Illustrative five-stage greenhouse range candidates (geometric circular coverage before exclusions, overlap or boundaries). The built tiers follow [Exploration and regional goals](exploration-and-regional-goals.md#the-wall-and-the-way-past-it) instead: 16 m, 24 m, then 36 m.

| Stage | Maximum radius | Potential coverage |
| --- | ---: | ---: |
| 1 | 16 m | 804 m² |
| 2 | 20 m | 1,257 m² |
| 3 | 32 m | 3,217 m² |
| 4 | 48 m | 7,238 m² |
| 5 | 64 m | 12,868 m² |

Range and restoration throughput are independent upgrade characteristics. Larger coverage is not instant restoration. Stage numbers and capacities require separate balance work and must fit the approved five-stage machinery progression. Other contributors (including renewable equipment, scrubbers and water returns) need their own applicability, range and budget rules; do not apply the greenhouse table to all equipment.

Use actual supplied operating work, water and power and actual emissions. Preserve positive/negative cancellation before health clamping and fair redistribution of genuinely unused work among overlapping contributors. Do not duplicate overflow, lose valid work owing to processing delays, or silently bank limitless work while a machine is fully saturated. Specify saturation/idle behaviour explicitly. Local pollution continues to damage health, and positive restoration can fully counteract it.

Index source coverage and unsaturated candidates within bounded ranges; do not repeatedly search the entire map or all fully restored interior samples. Saturated regions become eligible again if pollution or other valid changes reduce health.

### B. Natural ecological propagation

Every 200 simulation ticks (10 seconds), the worker samples donors and water quality from the beginning of the environmental update. One dry edge connects two cardinally adjacent 4 m samples, including at a chunk boundary. A corner or a water gap cannot carry growth. One or more neighbours at **80% or above** supply exactly one increment to land below **60%**. Passive growth therefore stops after one band. Industrial work can still reach 100%.

Direct signed work takes priority. The passive increment only fills remaining room below 60%. Any coal emissions landing on that sample in the ten-second window suppress that increment, even when the positive work cancels the damage. Suppression expires at the end of the window. Natural growth draws no industrial work, power or water. Construction masks plants while soil health keeps evolving.

### C. Terrain-dependent ecological potential

[Shared terrain queries](../../src/core/land-ecology.ts) derive habitat from the existing map. Dry terrain edges touching authored water take precedence. Elsewhere the sample centre uses the painted terrain's elevation and gradient, with a rock threshold of 0.35. Partial map edges and mixed samples count only their actual land area toward land recovery.

| Habitat | Health points per ten seconds | From zero to 60% | Appearance |
| --- | ---: | --- | --- |
| Lowland valley | 1 | 10 min | Warm grassland and shrubs |
| Shoreline | 0.5 + water quality / 100 | 6 min 40 s to 20 min | Richer bank vegetation |
| Rocky highland | 0.5 | 20 min | Sparse cover and exposed stone |
| Water | 0 | Requires treatment and returns | Independent source quality |

A bank shared by several sources uses the mean of their qualities weighted by metres of adjacent dry edge. Water never receives a land increment. A clean lake speeds up growth only when a nearby land donor exists.

Connected water sources keep independent volume, quality, consumption, rain refill, treatment and returns. Mixed samples store separate land and water health. The shoreline multiplier reads water quality without changing water volume or quality.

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
| Natural ecological recovery | 10 seconds (200 ticks) |
| Stable chunks | Event-driven wake-up |
| Vegetation/health texture refresh | Dirty state or meaningful visual change |

A simulation step allows 2,048 visits to the current environmental epoch. The worker plans signed work and recovery against unchanged health and publishes the result atomically. Further contributions accumulate while that epoch finishes. Only under-cap neighbours of current donors need a recovery visit. Crossing a threshold updates local membership. Once the last target stabilises and suppression clears, machine-free updates sleep.

Remote factories, transport, water and environmental work continue while the game simulation is running, including when outside the rendered area. This is not a commitment to progress while the game is closed; preserve the existing no-offline-advance save semantics. World-size scalability and large-factory/logistics scalability are distinct performance problems; audit the latter separately.

### World and save contracts

The version 5 environment adds optional `nextRecovery`, `suppressedLand` and an unfinished epoch's `recovery` flag. Rebuild the ordered active set from saved land health, including uniform chunk perimeters. Replay an unfinished plan to its saved visit cursor before advancing it. Older Basin saves start at the next recovery interval and finish pending industrial epochs under their original rules. Presentation buffers and route clearances stay out of gameplay saves. The authored map fingerprint and incompatible-map rejection remain unchanged.

## 6. Terrain elevation integration

Follow [terrain elevation](terrain-elevation.md): authoritative continuous heightfield sampling independent of construction/environment resolution, consistent interpolation, movement and placement rules, level foundations, 3D ports and level water surfaces. Retain the flat fixture. Keep the earlier terrain/elevation-aware industry milestones and separate engineering scope.

Expose shared world-space queries for ground height, slope, terrain class, water/shoreline membership, ecological potential and relevant occupancy. Author or precompute static ecological metadata. Future grading invalidates only affected terrain, environment samples, neighbouring boundaries and relevant infrastructure; do not silently move machines, change source volumes or erase restored health. Exact editing effects require a later design review.

Height and terrain shape affect grounding, habitat, colour and vegetation. Pumping head, wind balance, slope-dependent pollution, flooding, river flow, grading and rail geometry remain outside this phase.

## 7. Rendering and visible recovery

The ground shader and stable scatter share the same habitat query. Only changed health, nearby occupancy and detail residency require vegetation changes. Candidate roots follow the terrain. As health falls, the same plants shrink and retreat.

| Health | Visible growth |
| --- | --- |
| 0–20% | Exposed soil and the first pioneer grass |
| 20–40% | Patches of grass and softer ground colours |
| 40–60% | Established grassland and low shrubs |
| 60–80% | Fuller cover and maturing shrubs |
| 80–90% | Flourishing land that can seed its neighbours |
| 90–100% | Occasional trees growing toward 2–3 m |

Mature open valley has about one tree candidate per 200 m² after density selection. Shoreline density is lower and rocky highlands exclude trees. Forests, meadows and thinned paths [painted in Terrain Lab](../../tools/world/README.md#terrain-lab-basin-and-ecology) override this scattering, on highlands too. Individual trees between the player and camera fade to 25% visibility. Free Cam restores them. A tree turns solid once it is half grown, at 95% land health: its trunk stops the player and vehicles, while its crown and all smaller vegetation stay passable. Placement ignores trees, and one that a building displaces loses its trunk too. A tree that somebody stands in waits until they have moved.

Land a greenhouse has worked is a **garden**, saved by position and reach. A first greenhouse's garden grows 20 to 50 trees, and better greenhouses grow more over their larger circles, on any habitat from 50% health, flowers from 35%, and valley grass. Its ground is painted greener for the same health, and trees leave 5 m free around its centre. The placement rules are in `src/core/tree-sites.ts` and `terrain-layout.ts`.

Distant terrain retains health colour. The nine nearby detail patches share a tree batch, with thin instances for smaller vegetation. Occupancy edits invalidate only nearby patches, including cross-border crowns.

## 8. Regional progression and objectives

The agreed design for regions, goals and the optional guide is in [Exploration and regional goals](exploration-and-regional-goals.md).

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
| 5. Handcrafted world expansion | Implemented; superseded by Release Basin | 512 m playable world with distributed resources and distance-based presentation residency. The 256 m scale fixture remains available for environmental profiling. |
| 6. Ecological recovery | Implemented | Habitat-dependent growth across one edge, persistent soil, tree clearance and local Field Kit feedback. |
| 7. Regional objectives | Proposed | Regional health summaries, milestones, overlays and optional full finite-world recovery. |
| 8. Long-range logistics | Deferred | Freight stations, trains and separate terrain-engineering design; bridges/tunnels later. |

Future changes to ranges, sample spacing, natural recovery or objectives need separate balance review.

## 10. Validation and performance

The scale fixture isolates environmental work. Factory steps include production and physics. Browser timings include drawing the whole scene. Keep these measurements separate when comparing changes. Additional untouched land should leave active sample outcomes and visit counts unchanged.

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

### Phase 6 local measurements · 12 December 2026

Run the following from the repository root. Keep these diagnostics local and manual. CI uses focused tests and the bounded worker smoke fixture.

```powershell
node tools/restoration-bench.ts --scales
yarn build:prod:stats
node tools/scenes/check-export.ts --build
node tests/acceptance/ecology-factory.ts
node tests/acceptance/ecology-browser.ts --factory
node tests/acceptance/ecology-browser.ts
```

**Scale.** On the Ryzen 9 7900X3D, the same layout on 40, 256, 512, 1,024 and 2,048 m squares produced identical sparse health and exactly 91,179 visits per world. The test ran 700 industrial epochs and 65 further ten-second intervals with no equipment. It peaked at 22 recovery targets. The machine-free phase used 258 visits, then a sleeping interval used zero. The 61 nonzero samples occupied 554 bytes of JSON health data. The 95th percentile across warmed industrial epochs was 0.054–0.068 ms. Epochs including a natural update measured 0.064–0.097 ms at the 95th percentile. See `tmp/restoration-bench/scales.json`.

**Renewable installation.** The local fixture prepared technology and equipment at East Lake. Two wind turbines, a battery, pump, treatment and greenhouse simulated all water, energy and restoration. After 9,001 ticks the greenhouse had consumed 51.17 L and fully restored 440 m². A sample 12.75 m from the greenhouse reached 30% despite being outside its 12 m reach. Dismantling and reloading left the same sample growing. After 1,400 more ticks it reached 38% and both full simulation captures matched. The serialized save was 5,083,424 bytes. Simulation steps measured 0.172 ms at the 95th percentile with a 58.54 ms maximum. This fixture exercises an operating site with prepared research and equipment. It does not measure time to earn the installation.

**Production views.** The browser diagnostic loads prepared version 5 Basin snapshots without recovery fields through Continue. It holds water quality constant and compares local land at 0%, 30%, 60% and 100% in the valley, at the bank and on the ridge. The separate factory views load simulated saves before and after dismantling. Inspect the PNGs and JSON reports in `tmp/ecology`. The game map SHA-256 remained `948856aadd5dcfe3a5253c46c135e12ce6ef9110816d09deb24bf7f52b40d59a`.

The 1280 × 800 headless Chromium run used ANGLE with SwiftShader software rendering. Each cell reports mean milliseconds per frame and draw calls per frame over 12 frames after warm-up. These are whole-scene measurements. Camera angles differ between habitats and remain fixed within each row.

| View | Barren 0% | Recovering 30% | Natural limit 60% | Restored 100% |
| --- | ---: | ---: | ---: | ---: |
| Valley | 112.2 ms / 87 | 130.4 ms / 101 | 153.3 ms / 115 | 177.2 ms / 117 |
| East Lake | 118.5 ms / 82 | 130.8 ms / 110 | 147.8 ms / 126 | 161.2 ms / 134 |
| Ridge | 132.5 ms / 87 | 146.6 ms / 107 | 167.4 ms / 125 | 187.0 ms / 129 |

The mature valley added 30 draw calls relative to barren ground, with 35 resident trees sharing a batch. Counts in the report cover all nearby patches, including lower ground around the ridge. Software rendering was slow even on bare ground. Interactive frame rates on a hardware GPU remain unverified. The focused Babylon fixture checks the four corridors, individual fading and restoration on camera rotation, Free Cam travel, local construction clearance and dismantling.

## 11. Deferred decisions and non-goals

Deferred work includes full procedural generation, dynamic rivers and flooding, wind-driven pollution, biome migration, individual plant simulation, soil chemistry, terrain modification, rail construction and scheduling, bridges, tunnels and stacked infrastructure.

Open decisions include region boundaries, completion criteria, future machine upgrades, travel times, device budgets and the policy for future map replacements. The implemented Basin rules above form the current playtest baseline.

**Design principle**

Industry establishes healthy land. Nature fills the neighbouring gaps. Expanding into a distant district still takes local restoration work.
