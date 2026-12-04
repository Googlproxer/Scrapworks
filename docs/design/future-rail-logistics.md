# Long-range rail logistics and civil engineering

**Status:** Future design reference; explicitly deferred. No implementation of trains, grading, bridges or tunnels is authorised by this document.

**Recorded:** 2026-12-04

**Related:** [Terrain elevation and terrain-aware industry](terrain-elevation.md)

## Vision

Trains should eventually provide long-range freight transport between industrial districts. Conveyors and pipes retain their role in local distribution and machine-to-machine connections. Continuous terrain creates a meaningful engineering challenge for long-distance routes and makes land preparation useful beyond factory construction.

The player should progress from manual salvage to individual production lines, interconnected factories, and eventually regional industrial networks. Engineering the landscape should complement the wider goal of environmental restoration rather than replace it.

## 1. Proposed network roles

| Infrastructure | Intended use |
| --- | --- |
| Conveyors | Continuous, local material transport between machines and nearby buffers. |
| Pipes | Local fluid networks, preserving existing fluid rules until separately expanded. |
| Freight trains | Long-distance, high-volume batch transportation between logistics hubs. |
| Freight stations | Interfaces between rail cargo and local factory logistics, including loading/unloading and buffering. |

No exact crossover distance, capacity, speed, station footprint or research cost has been approved. Establish these through separate balance work. Trains should provide a distinct reason to build a regional network, not merely act as expensive conveyor segments.

Potential districts include extraction facilities, central fabrication complexes, renewable energy areas, shoreline processing facilities and remote restoration operations. Geography should influence the locations and routes between them.

## 2. Rail alignment and geographical constraints

Railway routes should be capable of following continuous curves and gentle gradients. Do not constrain future track geometry to cardinal 1 m grid edges. Stations and other fixed structures may still use the construction grid.

Potential routing approaches:

- **Surface alignment:** Follow the landscape's contours; a longer route can be cheaper or easier to construct than a straight one.
- **Cuttings:** Excavate shallow terrain to maintain an acceptable rail grade through a rise.
- **Embankments:** Raise the ground or provide engineered support through a depression.
- **Bridges and viaducts:** Span rivers, valleys or existing infrastructure.
- **Tunnels:** Pass through a ridge where a surface route would be excessively steep or indirect.

The route planner should eventually consider track length, gradient, curvature, terrain, earthworks, crossings, construction materials, freight throughput and travel time. These are design opportunities rather than requirements for the initial terrain system.

### Gradient contrast

Railways should have substantially gentler permitted gradients than conveyors. This makes land preparation and route selection meaningful.

| Infrastructure | Illustrative maximum incline | Approximate grade |
| --- | ---: | ---: |
| Conveyor | 30° | 57.7% |
| Railway | 2° | 3.5% |

The numbers are provisional gameplay examples, not statements of real-world railway standards. At 2°, climbing 5 m requires about 143 m of horizontal run, which illustrates why a short direct route up a hill may be unsuitable for trains. Evaluate map scale and intended journey length before choosing actual limits. Avoid creating terrain that makes practical rail routes impossible without advanced civil engineering.

Future rail design should also evaluate minimum turn radius, smooth grade transitions, station approach geometry and connection continuity. Consider whether gradients merely constrain placement or also affect train performance; do not commit to a traction model at this stage.

## 3. Basic terrain modification

Land preparation is a separate future feature, applicable both to factory districts and railway corridors.

A possible progression:

| Stage | Capability |
| --- | --- |
| Early game | Natural flat sites and short automatic machinery supports. |
| Developing industry | Constructed foundations and access ramps. |
| Established industry | Engineered terraces, retaining walls and basic grading. |
| Regional infrastructure | Rail cuttings, embankments and route preparation. |
| Advanced civil engineering | Bridges, viaducts, tunnels and complex crossings; potentially larger-scale excavation or reclamation. |

The player should be able to prepare a level machine site or a gently sloped transport corridor without manually editing every terrain sample. Potential tools include area grading to a target elevation and corridor-based grading along a planned alignment. Exact controls, costs, research gates and material handling remain open.

Before allowing terrain modification, define how edits interact with existing structures, resource deposits, water bodies, environmental restoration state, save data and player access. Reject incompatible edits with a clear reason. Do not silently shift or bury existing machines, destroy resources or change water quantities. A terrain edit may require rebuilding affected infrastructure or using engineered supports, subject to a separate design decision.

## 4. Bridges and viaducts

Future bridges should allow rail routes to cross valleys, rivers and potentially roads or industrial infrastructure while maintaining a suitable gradient.

Design considerations for later work:

- Independent deck elevation and track alignment.
- Clearances above terrain, water, machinery and other routes.
- Support/abutment positions and span limits.
- Compatible crossings without unintended occupancy or collision conflicts.
- Construction expense versus a longer surface route.
- Visual consistency with Scrapworks' utilitarian engineering aesthetic.

Do not add bridge placement, structural physics or multi-level construction in the initial terrain feature. Abstract support rules will likely be sufficient for gameplay unless a later design explicitly calls for structural simulation.

## 5. Tunnels

Future tunnels should offer expensive but geographically efficient passage through ridges or other difficult terrain.

A continuous surface heightfield alone cannot represent an underground void. Tunnels will need a distinct route elevation, portal placement, clearance and occupancy rules, as well as a presentation strategy for underground travel. Possible implementations include separate tunnel corridor geometry and local portal cuts, without requiring the entire world to become volumetric terrain.

Design considerations for later work:

- Valid entry/exit portals and gradual approach gradients.
- Adequate cover and separation from the surface and other infrastructure.
- Interactions with deposits, foundations and water bodies.
- Visibility of underground routes during planning and inspection.
- Cost and route length relative to cuttings, bridges or surface alternatives.
- Save/load and editing behaviour.

Full tunnelling, terrain excavation, underground player traversal and underground logistics are not part of the current scope. Underground player movement is an open design question, not an implied requirement.

## 6. Architectural preparation now

The terrain and modular construction changes should avoid unnecessary future constraints, but must not prebuild rail-specific systems.

| Preserve now | Reason |
| --- | --- |
| Continuous terrain height queries independent of construction resolution | Future alignment and grading can sample a route at arbitrary positions. |
| Absolute world-space elevation distinct from natural ground height | Allows future elevated and underground infrastructure to have independent elevations. |
| Three-dimensional port and connection coordinates | Supports slopes, platforms and future freight-station interfaces. |
| Physical world-space distances | Allows transport routes to follow actual geometry rather than merely count cells. |
| Separate placement occupancy and collision | Leaves room for bridges and underground routes to share X/Z coordinates where clearances permit. |
| Terrain data that could support local edits | Avoids requiring a wholesale world rebuild for every future grading operation. |
| Extensible, versioned world/save contracts | Leaves a path to persist terrain changes and new infrastructure types. |

Do not introduce a full track graph, spline editor, train scheduler, multi-level occupancy implementation, volumetric terrain, bridge physics or tunnel simulation as speculative prerequisites. Design clear interfaces for current needs and defer specialised systems until their requirements are established.

## 7. Development roadmap

| Order | Workstream | Scope |
| --- | --- | --- |
| 1 | Modular construction grid | Independent change: 1 m cells, multi-cell and irregular machine footprints, precise ports. |
| 2 | Terrain elevation | Continuous heightfield, slopes, player movement, level water surfaces and flat-world regression coverage. |
| 3 | Elevation-aware industry | Level adjustable foundations, inclined conveyors, elevation-aware pipes and connections. |
| 4 | Terrain engineering | Basic grading, excavation, ramps, embankments and retaining walls. |
| 5 | Long-range rail logistics | Tracks, freight trains, loading/unloading stations, routing and network operation. |
| 6 | Advanced civil engineering | Bridges, viaducts, tunnels and more complex crossings. |

The order expresses logical progression, not milestone dates or a commitment to implement all workstreams consecutively. The modular-grid work and terrain work remain separate changes. Workstreams 4–6 are deferred; their detailed requirements must be reviewed later.

## 8. Open decisions for future rail design

- Target world scale, travel distances and freight demand.
- Rail alignment authoring and route-planning controls.
- Minimum curve radii, maximum grades and allowable grade transitions.
- Train speed, capacity, power/fuel source and progression.
- Single- versus double-track operations, signalling, junctions and scheduling complexity.
- Station footprint, cargo loading/unloading and buffers.
- Terrain preparation interface, cost and resource recovery.
- Bridge and tunnel placement, construction and clearance restrictions.
- How infrastructure affects or coexists with environmental restoration.

Do not resolve these questions incidentally during the current terrain or grid work. Revisit them when the game has a suitable map scale, mature local logistics and a demonstrated need for regional freight transport.
