# Player traversal, organic tracks and raised roads

**Status:** Steps 1 (light scrap buggy) and 2 (visible tracks) implemented December 2026; later steps are future design reference.  
**Recorded:** 2026-12-12

**Related:** [World architecture and environmental restoration](world-architecture-and-environmental-restoration.md) · [Terrain elevation](terrain-elevation.md) · [Structural geology](structural-geology.md) · [Long-range rail logistics](future-rail-logistics.md) · [Player progression](player-progression.md) · [UI/UX overhaul](scrapworks-ui-ux-overhaul.md)

## 1. Design intent

The active map, Release Basin, is 1,024 × 1,024 m. Expansion beyond the starting factory makes repeated pedestrian journeys increasingly inconvenient. The player already has unlimited sprinting; early factories are intentionally compact and do not require personal mobility equipment. Do not add stamina, another sprint upgrade or factory traversal infrastructure as prerequisites.

The first significant traversal unlock should be a directly controlled personal buggy. It allows the player to explore freely, establish a second factory or remote resource outpost, and carry some construction materials. Frequent journeys organically create recognisable tracks across the terrain.

As restoration reaches those routes, established tracks can slow or halt ecological propagation. The player can compensate by installing restoration machinery on the other side, abandoning the route, or replacing it with an elevated road. The road system should reward engineering rather than discourage exploration.

**Core decisions:**
- Vehicles are freely steerable, not restricted to grid cells or road splines.
- Tracks arise from actual traffic; no player-placed road tiles are needed to create them.
- Tracks become visually noticeable quickly, while ecological consequences emerge later and are discovered through observation.
- Heavy industrial vehicles, especially the tracked carrier, produce substantially greater disturbance.
- Raised roads are smooth spline-generated decks between player-placed supports, not a chain of square road tiles.
- Raised roads should normally provide enough clearance for off-road driving beneath them.
- Walking and off-road driving remain valid after roads are unlocked.

## 2. Vehicle progression

| Vehicle | Intended role | Environmental character |
| --- | --- | --- |
| Light scrap buggy | First personal vehicle; exploration, trips between factories, small cargo | Narrow wheel tracks and relatively low compaction |
| Utility rover | Later exploration and outpost construction with greater cargo and range | Greater disturbance, increasing with payload |
| Heavy tracked carrier | Large cargo loads and difficult terrain; low-speed manoeuvrability | Broad tread marks and major disturbance, especially during skid steering |
| Advanced low-impact vehicle | Later mobility through recovering or restored regions | Reduced disturbance, improved efficiency |

Only the buggy is needed for the initial traversal milestone. Other classes are candidate later additions, not an obligation to implement all at once. Distinct vehicle roles should remain useful rather than simply replacing one another with faster tiers. Use the existing scrap-to-refined industrial aesthetic. Exact unlock requirements, recipes, dimensions, handling, speed, storage, energy consumption and upgrade counts remain open.

An electric drivetrain, battery, local charging and cargo storage are promising options. Evaluate charging friction against short trips on the current map. Direct control should include comfortable steering, reversing, braking and entering/exiting the vehicle. Preserve player agency and off-road play; avoid forcing vehicles to follow generated routes. Provide a recovery mechanism for a stuck or overturned vehicle, with its cost and controls to be decided. Grown trees are solid, so a restored forest has to be driven around.

## 3. Organic track formation

Vehicle ground contact deposits wear along the actual swept path, including curves, diagonal traversals, wheel ruts, turning circles and intersecting routes. A repeated journey between two locations gradually forms a winding road without any deliberate construction action.

Keep two related but independent persistent quantities:
- **Surface wear:** visible ground disturbance, tyre/tread impressions, dust and reduced surface vegetation. Responds rapidly to traffic.
- **Soil compaction:** slower accumulated ecological disturbance, influencing restoration permeability and local recovery.

Visible marks should appear on the first journey, and a recognisable trail should emerge after a few repeated trips. This is a playtest target, not a fixed pass count. Compaction should take longer to become consequential for a light buggy. A heavy carrier may create visible and ecological disturbance substantially faster. Saturate both values rather than growing them indefinitely.

| State | Visual effect | Ecological effect |
| --- | --- | --- |
| Initial passage | Fresh wheel/tread impressions | Little lasting effect for a light buggy |
| Repeated traffic | Clearly recognisable curved track | Gradual decline in permeability |
| Established route | Persistent bare or compacted surface | Strong resistance, potentially blocking propagation |
| Abandoned route | Marks soften and vegetation returns over time | Compaction gradually recovers where restoration can reach |

Abandonment is a recovery state, not a mandatory progression stage. Established tracks may modestly improve handling or rolling efficiency to encourage reuse; this is optional and must not create an incentive to unnecessarily damage fresh ground.

Surface wear is not a change to terrain elevation. Physical rut deformation, mud simulation and terrain excavation are deferred. Use terrain material blending and vegetation suppression for the first implementation, with transient marks for immediate feedback.

## 4. Restoration interactions and discovery

Store compaction independently of environmental health so a vehicle can create a latent obstacle on already dead ground. The landscape should initially read as a pleasant visual record of travel, not a warning system.

Do not explain compaction in the buggy unlock tutorial, flash environmental damage notifications for every journey, or reveal future blockers in a mandatory overlay. When green terrain reaches a worn track, the player should observe that growth slows or stops, potentially leaving barren pockets or a sharply visible boundary. Existing Field Kit local ecology diagnostics should eventually expose ground disturbance and limiting restoration factors on demand. Provide enough information for the player to diagnose and solve the problem without a tutorial spoiler.

The active world restoration design currently uses bounded greenhouse and scrubber influence, 4 m land/water health samples, 64 m chunks and four-neighbour passive spread. Land at 80% or more supports neighbours up to 60%. Preserve existing budgets, source range and water/land separation.

Proposed integration:
- Represent resistance to passive spread across affected land-sample boundaries, including diagonal or curved roads which do not follow the sampling grid.
- Severe compaction may block propagation across a continuous track; low compaction only slows it. Do not turn a whole road network into an abstract infinite barrier. Growth can go around its ends or through unblocked gaps.
- Distinguish cross-track permeability from the health of the track itself. A coarse sample may contain both a compacted narrow lane and healthy surrounding land.
- Review how active greenhouse work crosses a track. A purely radial source would bypass the intended obstacle; use a bounded permeability-aware reach rule for applicable land restoration or explicitly define a limited direct-work exception. Do not accidentally remove useful greenhouse reach or duplicate restoration budgets. A greenhouse placed on the other side must be able to restore that side independently.
- Allow active restoration at the edges of, or directly on, an abandoned compacted area to gradually loosen compaction even when passive propagation is initially blocked. Avoid a permanently unrecoverable state in which healing requires health and health requires healing.
- Ground traffic over a restored area can suppress recovery and vegetation; exact direct health loss (if any), thresholds and recovery rates require balance work. Occasional light off-roading should not be punitive.

Potential responses: additional greenhouses on the isolated side (the road remains), abandonment or rerouting, elevated roads that allow the old surface to heal, and potentially permeable surfaces or ecological crossings in a later design. Avoid a single mandatory solution.

## 5. Vehicle-specific disturbance

Model ground-contact characteristics, not only vehicle speed. Mass, payload, contact width, traction/slip and steering behaviour can influence wear and compaction. The tracked carrier should leave broad tread impressions, with particularly severe disturbance from pivot turns. Sample actual ground contact so stationary wheel spin or skid steering can matter, but idle parking does not indefinitely apply travel wear.

Illustrative relative compaction targets per metre of normal ground travel (light buggy = 1):
 
| Vehicle / load | Relative disturbance |
| --- | ---: |
| Advanced low-impact vehicle | 0.25 |
| Light buggy | 1 |
| Utility rover, empty | 1.8 |
| Utility rover, loaded | 3 |
| Tracked carrier, empty | 4 |
| Tracked carrier, loaded | 7 |

These numbers are gameplay hypotheses, not physical measurements or approved balance. Tracks do not inherently exert greater ground pressure than wheels at the same mass; the carrier's high disturbance is justified by mass, payload, tread action and skid steering. Test severity and frequency against actual travel distances and restoration times.

## 6. Spline-based raised roads

The player places structural supports at chosen X/Z positions and deck elevations. The road is generated as a continuous smooth surface connecting the supports. Optional grid snapping helps at factory interfaces but is never required for general routing. The support foundation, deck and clearance are separate concepts from the 1 m machine occupancy grid.

Suggested construction workflow:
1. Place the initial support, choosing its deck elevation.
2. Preview the next support and the connecting road geometry.
3. Validate curvature, grade, span, terrain clearance and clashes before confirming.
4. Continue support placement to extend the route.
5. Finish with a drivable access ramp, or join an existing compatible road.
6. Allow later editing or removal of supports/segments with safe handling of dependent geometry, vehicles and material costs.

Generate a continuous three-dimensional spline from the support positions and deck elevations, with smooth horizontal and vertical transitions and stable tangents. Choose the interpolation scheme during implementation; a spline that overshoots into terrain or violates a curve radius is not valid simply because its control points are valid. Keep advanced tangent handles optional; ordinary construction should work with support placement alone.

The preview should show the actual deck and support geometry, access ramps, clearance and invalid spans. Support spacing, maximum grade, minimum turning radius, width and structural cost are design constraints. Check the entire swept deck, not only control points. Default alignment should be level across the cross-section unless banking is separately designed. Build a consistent drivable collision surface from the same geometry used by presentation; avoid seams, abrupt steps and excessive collider cost.

Junctions, branches and merging networks are natural extensions but may follow the first continuous route implementation. Define an explicit junction node or equivalent rather than assuming intersecting splines always connect. Grade-separated crossings should not join accidentally. Do not introduce a full traffic AI or automated vehicle routing as a prerequisite.

## 7. Clearance and ecological footprint

Raised roads should normally be high enough to allow continued off-roading under the road, rather than becoming walls dividing the world. A provisional default target is 4–5 m of clearance from terrain to deck underside, subject to actual vehicle envelopes, deck thickness, suspension travel and terrain changes between supports. Measure clearance along the whole span, not just at supports. Offer adjustable elevations; do not arbitrarily forbid lower decks when the player deliberately chooses them. Provide preview feedback on constrained clearance.

A supported deck should:
- Allow independent driving and walking beneath it, between support columns.
- Allow routes to cross at different elevations without forcing an intersection.
- Permit vegetation and ecological propagation below it except at actual ground-contact footprints.
- Accommodate future conveyors, pipes and other infrastructure where collision/clearance permits.
- Support normal manual steering, including off-road approaches, ramps and playful driving.

Vehicles on the deck do not deposit wear into the ground underneath. Access ramps and support footings may retain a small real ground footprint. Raising a road does not instantly erase the existing track; that track should visibly recover over time when traffic stops and restoration can reach it. If the player continues driving beneath the road, that ground contact still creates disturbance. Do not treat the projected deck area as occupied or ecologically blocked merely because its X/Z coordinates overlap the terrain.

Assess the height/size of mature vegetation separately. Avoid invisible collisions or vegetation penetrating road surfaces; low vegetation should be able to recover below a deck, with sensible clearance-dependent treatment of tall growth.

## 8. Spatial implementation and persistence

The current browser-first game uses Babylon.js presentation, a TypeScript worker, a 1 m construction grid, a 2 m terrain lattice, a 4 m environmental grid and 64 m chunks. Do not change these global resolutions just to support tracks.

Candidate design:
- A separate sparse chunked ground-disturbance raster in world X/Z, with finer resolution than health samples (e.g. 0.25–0.5 m candidates; benchmark before choosing).
- Allocate only touched chunks. Store bounded wear/compaction channels and dirty regions; allow fully recovered state to be released.
- Rasterise swept ground contact between authoritative vehicle physics samples to prevent gaps at higher speeds. Use distance/contact events instead of frame-based accumulation. Handle chunk borders, steep terrain and overlapping paths.
- Use contact surface identity to distinguish terrain from elevated decks, foundations and other structures. Consider future overlapping surfaces/overhangs without assuming every vehicle contact lies on the heightfield.
- Generate visual ground blending and local transient marks from the authoritative layer. Use dirty-chunk uploads and visibility-based rendering; do not store each journey or spawn permanent decals without bounds.
- Derive cached directional permeability from the fine disturbance layer for the existing environmental graph. Do not rely solely on average compaction over a 4 m cell, which could erase a narrow barrier. Conversely, do not mark every partially touched sample as entirely blocked. Prototype continuous curved and diagonal barriers, endpoints, junctions and gaps; edge resistance alone may require local subcell connectivity for reliable topology.
- Integrate compaction recovery into bounded environmental work, using active/dirty regions and the existing worker epoch model. World size alone must not determine per-tick cost. Respect deterministic save/resume behaviour and existing no-offline-progress rules where applicable.

Store vehicles, cargo/energy if implemented, their position/orientation, disturbance chunks, stable support IDs, deck links and construction parameters in versioned gameplay saves. Regenerate derived meshes, colliders and permeability caches from authoritative state. Existing Basin saves should default to no vehicles, no tracks and no raised roads, subject to explicit schema migration and validation. Maintain save ownership and conservation when constructing/dismantling vehicles and roads.

Road support/deck occupancy must support separate vertical layers without reserving every underlying construction cell. Check actual footprints, swept geometry and collisions with buildings, terrain and other routes. Integrate collision residency with physical actors, not only the camera. Evaluate physics and worker/presentation data costs at the current map scale and larger synthetic fixtures.

Keep the linear infrastructure data and geometry interfaces reusable for future railways, bridges, elevated pipelines or cableways. Their specialised grades, track physics, freight scheduling, construction rules and economic systems are separate future work. Do not build those features as speculative prerequisites.

## 9. Proposed delivery sequence

This is a candidate ordering for later planning, not a commitment to current milestones.

1. **Personal buggy:** Direct driving, terrain collision, enter/exit, recovery and persistent vehicle state. Validate useful travel times between the starting factory and remote outposts. Keep sprint unchanged.
2. **Visible organic tracks:** Add swept contact, rapid visible wear, continuous curved tracks, sparse storage and persistence. Make this satisfying before adding ecological penalties.
3. **Ecological disturbance:** Add compaction, permeability, recovery and opt-in diagnostics. Demonstrate delayed discovery and the additional-greenhouse solution.
4. **Raised spline roads:** Support placement and elevation, continuous deck/collision generation, ramps, sufficient underclearance, ground-contact discrimination and track recovery.
5. **Heavy vehicles:** Introduce tracked carrier and other cargo vehicles as expansion warrants; tune cargo, pivoting and environmental trade-offs.
6. **Future network expansion:** Junctions, improved structures, low-impact vehicles and rail integration as separately scoped features.

The first vehicle should be useful before raised roads are available. Heavy vehicles and road research can be reordered depending on playtest progression, provided the environmental challenge is discoverable and recoverable.

## 10. Acceptance and playtest cases

- Existing walking/sprinting and early factory navigation are unchanged.
- Buggy freely traverses non-cardinal terrain routes and has a practical reason to be used between factories.
- First-pass marks are visible and repeated curved trips form a recognisable trail without grid stair-stepping; intersecting and diagonal routes work across chunk boundaries.
- A few exploratory trips do not significantly impede restoration; repeated travel can create a latent barrier on barren ground. Heavy loaded carrier traffic and pivot turns create greater disturbance than comparable buggy travel.
- Restoration encounters a worn route and is measurably impeded; it can travel around an endpoint or through an appropriate gap. Independent restoration machinery works on the far side. Water health, industrial budgets and unrelated restoration behaviour remain correct.
- No compulsory early warning spoils the discovery; local ecology diagnostics reveal the actual limitation when inspected.
- Supports placed off-grid produce a smooth driveable road with no seams or terrain clipping. Invalid span, curve and grade cases receive useful preview feedback.
- Vehicles cross beneath a sufficiently elevated road and drive over it without depositing ground wear. At-grade ramp contact and off-roading below still produce appropriate wear.
- After replacement by a raised road and cessation of ground traffic, the original compacted track gradually heals under active restoration. The deck footprint does not obstruct propagation; only true ground-contact footprints do.
- Save/reload preserves vehicles, tracks, supports and links; repeated loads do not duplicate material ownership or damage. Untouched chunks require no track storage or recurring wear work.
- Profile repeated traffic, chunk transitions, multiple routes and large synthetic worlds against browser performance targets.

## 10a. Implemented scrap buggy (step 1)

Choices approved for the first vehicle, December 2026:

- **Unlock:** *Personal transport* research after Basic Fabrication and Electrical Assembly (regional catalogue only). The scrap buggy is crafted by hand or MiniFab (8 plate, 4 wire, 4 mechanical parts, 2 electrical parts), carried as a bag item and deployed in build mode on a 2 × 3 cell footprint. Deconstruct mode picks it up whole, cargo included. Players may own several; each saves its pose and cargo.
- **Energy:** none in v1. A battery and charging pad may follow.
- **Cargo:** an 8-slot hold, opened by inspecting the buggy within 2.5 m of its chassis or while seated, using the machine transfer panel.
- **Handling:** arcade tuning on Rapier's ray-cast vehicle controller (`src/simulation/physics/vehicle-rig.ts`, settings in `src/content/vehicles.ts`): about 12 m/s top speed and 5 m/s reverse, braking through engine force (Rapier's wheel brake does not grip the landscape trimesh), and parked buggies sleep so they hold on slopes. Steep climbs (around 40°) stall it; the existing wading barriers stop it at deep water.
- **Controls:** W/S throttle, brake and reverse; A/D steer; E enters the nearest buggy in reach or leaves it (the exit spot is the first clear side); R sets it back on its wheels for free. While seated the player cannot salvage, build, pick up or use factory commands. The camera swings behind the buggy while driving forwards unless the player is orbiting.
- **Presentation:** original procedural placeholder (`src/game/views/buggy-geometry.ts`) with steering front wheels and spinning hub bars. The driver is hidden while seated until a sitting pose exists.

## 10b. Implemented visible tracks (step 2)

- **Authoritative layer:** `src/simulation/ground-wear.ts` keeps surface wear in world resources (`groundWear`), a sparse raster of 0.5 m cells grouped by the 64 m world chunks; only touched chunks are stored and saved. Each physics substep, every wheel touching terrain reports its contact point and the chassis velocity there; wear is splatted bilinearly along that travel, so wear per metre is the same at any speed and curves and diagonals stay smooth. Parked or creeping wheels add nothing, and elevated surfaces other than terrain will not wear the ground.
- **Rates:** one wheel pass adds 12 (of 100). A buggy's front and rear wheels share a lane, so one trip leaves a faint pair of marks, a few trips make a clear track, and about four to five trips wear bare earth. Marks below 40 fade by one point every 20 s (a single trip fades in about eight minutes); established tracks stay until the compaction and restoration step defines their recovery.
- **Presentation:** `src/game/views/ground-wear-views.ts` drapes one translucent sheet per worn chunk on the terrain's own triangles, textured from the wear cells (128 × 128 cells per chunk plus a one-cell border copied from the neighbouring chunks, so linear filtering blends a track's fringe across chunk edges instead of stepping at them; a chunk with no wear of its own gets a sheet when a worn edge cell reaches it); the sheet multiplies the lit terrain colour towards packed earth (unlit, so it keeps the terrain's own lighting and shadows and never shades differently from chunk to chunk), and the strength rises with wear. Ground scatter is not yet suppressed on tracks.
- Compaction, permeability and restoration effects (step 3) and raised roads remain future work.

## 11. Open decisions

- Buggy charging economy, if any, and handling tuned from playtests.
- Vehicle dimensions, road width, default clearance, span limits, curve radius and grade.
- Surface wear/compaction accumulation and recovery curves, environmental resistance thresholds and treatment of direct greenhouse influence.
- Disturbance raster resolution, edge/subcell connectivity model and storage/rendering budgets.
- Road joining/editing controls, material accounting, support types and junctions.
- Whether to implement permeable roads, ecological crossings, advanced personal traversal or low-impact vehicle upgrades later.

**Design principle:** The player discovers a landscape, wears a route into it, sees the consequences of industrial use, and eventually engineers a better way to travel. The transport network becomes a persistent record of both industrial expansion and environmental recovery.
