# Scrapworks: Modular Construction Grid Implementation Plan

**Status:** Implemented and verified locally. See the [implementation and qualification record](grid-resizing-implementation.md).

**Scope:** Construction, machinery footprints, placement, logistics and associated simulation systems  
**Priority:** Before final machinery modelling and integration

Upgrading from the 2 m construction grid requires a new game. Existing 1 m saves continue with the centred placement controls and deposits. Straight conveyor and pipe runs retain their crafting cost per metre. The proposed machinery dimensions remain provisional.

## 1. Background

Scrapworks currently uses a restrictive 2m construction grid, with production machinery generally occupying a single grid cell.

The recently developed machinery concept and model sheets demonstrate that this restriction will make it difficult to accommodate natural machinery proportions, distinctive silhouettes and relative machine sizes.

The construction system should instead accommodate the machinery designs while introducing spatial optimisation as an additional gameplay mechanic.

Players should be able to arrange machinery of different sizes and shapes, interlocking footprints and routing infrastructure through available spaces to maximise factory efficiency.

## 2. Objectives

- Introduce a 1m × 1m construction grid.
- Support machinery occupying multiple construction cells.
- Support rectangular and irregular machine footprints.
- Allow machinery footprints to rotate in 90-degree increments.
- Allow construction within unused portions of another machine's bounding rectangle.
- Support multiple independent connections along machinery perimeters.
- Preserve compatibility between all five machinery upgrade stages.
- Maintain intuitive placement and construction controls.
- Encourage spatial optimisation without making it mandatory.
- Establish consistent dimensional requirements for future Blender assets.

## 3. Design principles

### 3.1 Spatial optimisation

Factory construction should introduce a packing puzzle comparable to Tetris.

Players should be able to choose between loosely arranged factories with convenient access and compact factories that maximise available land.

The benefits of compact construction should emerge naturally through:

- Reduced conveyor and pipe lengths.
- Reduced infrastructure expenditure.
- Shorter travel distances.
- More efficient land usage.
- Additional space for expansion.

Do not introduce artificial production bonuses based on machinery proximity or factory compactness.

### 3.2 Machinery-driven footprints

Footprints should reflect machinery function and physical construction rather than forcing every machine into a standardised square.

Supported configurations should include:

- Squares.
- Rectangles.
- L-shapes.
- T-shapes.
- U-shapes.
- Stepped and other contiguous irregular shapes.

Irregular footprints should only be used where justified by the machinery design. Do not artificially complicate every machine.

### 3.3 Upgrade consistency

All upgrade stages belonging to the same machinery family must retain identical logical footprints, placement anchors and functional connection positions.

Upgrading a machine must not require relocating neighbouring machinery or rebuilding connected infrastructure.

The five-stage progression should remain primarily a visual, technological and functional improvement within the established spatial envelope.

## 4. Phase 1: Repository and architecture audit

The repository review on 4 December 2026 used `master` at `b06d755`. Angular owns application UI, Babylon owns presentation and picking, and the simulation worker owns the authoritative TypeScript world and Rapier collision. Recheck the target branch and capture the performance baseline before implementation.

| Area | Finding and implementation consequence |
|---|---|
| Authored world and environment | The exported world uses one 20 × 20 grid of 2 m cells. Terrain, lake IDs and volumes, restoration indexing and terrain rendering depend on it. Derive construction coordinates at runtime while keeping the authored grid. See [world compilation](../../tools/world/README.md). |
| Placement, occupancy and interaction | Factory placement validates one cell and derives the extractor target from that cell centre. Factory structural adds and removals are queued while subsequent commands can still read the current entities. Picking, inspection and reach also use single-cell assumptions. Use a shared footprint query and make accepted structural changes visible to each subsequent command. See [factory placement](../../src/simulation/factory-placement.ts), [worker step](../../src/simulation/ecs-runtime.ts) and [picking](../../src/game/views/selection-controller.ts). |
| Logistics and rendering | Material and fluid connections use cardinal side names and anchor adjacency. Cable validation measures between machine positions, while Babylon draws from model terminals. Conveyor progress and transfer cooldown both use ten ticks. Resolve stable ports and use shared geometry for validation and presentation. See [transport settings](../../src/content/transport.ts), [fluid simulation](../../src/simulation/environment.ts) and [power validation](../../src/simulation/power-connection.ts). |
| Save and native physics | The durable schema 2 envelope contains a version 3 gameplay snapshot. Load preflight checks exact authored-map identity and the worker validates native collider ownership and geometry. Committed backup export currently also calls live-world validation. The cutover needs a separate export path for intact pre-grid payloads. See [save resilience](../design/save-resilience.md) and [backup flow](../../src/persistence/save-coordinator.ts). |

Verify the remaining callers and fixtures that depend on these assumptions.

- Commands and worker validation, including the developer test building, toolbar actions and machine inspection.
- Entity publications, native collider reconciliation, snapshots and runtime machinery models.
- Scene export, authored markers, controlled test layouts and developer diagnostics.

## 5. Phase 2: Construction grid

### 5.1 Grid resolution

Introduce a 1 m × 1 m construction grid for machinery, conveyors and pipes. On the shipped map, derive 40 × 40 construction cells from the 20 × 20 authored grid. Both cover the same 40 m × 40 m world with the minimum X/Z corner at `(-10, -10)` metres.

Preserve existing:

- Physical world dimensions.
- World origin.
- Player movement speed.
- Player dimensions.
- Interaction reach.
- Camera behaviour.
- Resource distribution.
- Environmental simulation scale.

### 5.2 Environmental grid separation

| Grid | Resolution | Responsibility |
|---|---|---|
| Construction | 1 m | Placement, occupancy, local logistics and machinery footprints |
| Authored and environmental | 2 m on the shipped map | Terrain classification and rendering, authored reservations, pollution, restoration and water bodies |

Project each 2 m authored blocker cell onto the four aligned construction cells it covers. Snap each deposit’s runtime position to the centre of one construction tile, which it reserves while live. Retain its physical dimensions, ID and quantity. Keep the authored map format, Editor markers, environmental cell indices and lake IDs. Resolve environmental effects and shoreline attachments through the authored grid, even when their owning machine uses a construction-grid anchor.

### 5.3 Coordinate handling

Provide shared utilities for:

- World position to construction cell.
- Construction cell to world position.
- Construction cell to environmental cell.
- Footprint rotation.
- Footprint translation.
- Occupied-cell enumeration.
- Footprint bounds.
- Machine-local offsets, port facings and 3D terminal positions transformed into world space.

Use integer X/Z cell coordinates for placement and occupancy and world-space metres for distances, collision and movement. Convert metres to Editor centimetres at the presentation and authoring boundary. Define cell bounds as inclusive at the minimum and exclusive at the maximum, including at the world edges.

### 5.4 Ground height and future infrastructure

Give placement a shared ground-height query at a world-space X/Z position. Back it with the current flat surface at Y = 0. Resolve the foundation elevation during placement and store it in the placed transform so later ground changes can be handled explicitly. Keep ground occupancy, foundation elevation, physical collision and operational clearance separate. Terrain classification continues to use the authored cell lookup. See the preliminary [terrain elevation design](../design/terrain-elevation.md).

Use world-space port positions and physical path lengths for infrastructure geometry. Shared-edge adjacency belongs to local material and fluid connections. Future station structures can use the construction footprint and port rules while track follows continuous world-space geometry. The preliminary designs own later decisions about heightfields, grading, inclined segments, rail routing and layered crossings. See the [future rail design](../design/future-rail-logistics.md).

## 6. Phase 3: Variable machinery footprints

### 6.1 Footprint definition

Replace the assumption that machinery occupies a single cell or a fully occupied rectangular region.

Define footprints as collections of occupied local grid coordinates.

For example, an illustrative recycler footprint:

```text
XXX
XX.
```

Where:

- X represents an occupied construction cell.
- A period represents an unoccupied construction cell.

The bounding rectangle is 3m × 2m, but the machine occupies only 5m².

A neighbouring machine or logistics component may occupy the unused cell if physical clearance permits.

An equivalent data representation could contain:

```json
{
  "occupiedCells": [
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1]
  ]
}
```

The actual schema should follow the project's existing architectural conventions.

Width and depth may be retained as derived bounding dimensions but must not determine occupancy independently.

### 6.2 Footprint validation

Footprint definitions must be:

- Non-empty.
- Integer-aligned.
- Free of duplicate cells.
- Edge-connected for ordinary machinery.
- Deterministic under rotation.
- Inclusive of the occupied anchor cell at local `(0, 0)`.

Validate footprint definitions when loading machinery content.

### 6.3 Rotation

Support four orientations:

- 0 degrees.
- 90 degrees.
- 180 degrees.
- 270 degrees.

The placement anchor is the centre of the occupied local `(0, 0)` cell. At zero rotation, +X is east and +Z is north and forward. A positive quarter turn maps local X/Z offsets `(x, z)` to `(z, -x)`, with +Z rotating towards +X. Apply the same transform to occupied offsets, collider parts, attachments, port facings and model presentation.

The pointer stays on the footprint’s middle tile. Choose the lower column or row where an even dimension offers two middle tiles. Derive the stored model anchor from that tile and the rotated occupied bounds so square footprints do not shift as the player turns them. Four successive quarter turns must return every offset and facing to its original value.

### 6.4 Occupancy tracking

Maintain an efficient lookup between occupied construction cells and entity IDs.

An entity occupying multiple cells remains a single logical entity.

All occupied cells must resolve to that entity for selection, inspection, interaction and removal.

Use an indexed lookup for authored reservations and occupied building cells. Within a worker tick, an accepted placement or dismantle must be visible to the next command. Commit inventory, entity, occupancy and connection changes atomically and reconcile their colliders at the physics boundary. A rejected command leaves those state changes unapplied. Treat the index as derived state and rebuild it on world creation or restore.

## 7. Phase 4: Machinery footprint catalogue

Create a central, data-driven spatial catalogue covering every existing placeable machinery family.

The following dimensions are initial experimental proposals, not approved asset specifications.

| Machinery | Suggested bounds | Proposed shape |
|---|---|---|
| Scrap Extractor | 3m × 3m | Square |
| Mixed-Output Recycler | 3m × 2m | Stepped |
| Basic Fabricator | 2m × 2m | Square |
| Medium Fabricator | 3m × 3m | Recessed corner |
| Laboratory | 3m × 3m | Projecting console |
| Coal Generator | 4m × 3m | Irregular |
| Grid Battery | 3m × 1m | Rectangular |
| Wind Turbine | 2m × 2m | Square base |
| Solar Panel | 3m × 2m | Rectangular |
| Greenhouse | 4m × 3m | Rectangular |
| Air Scrubber | 3m × 2m | Rectangular or stepped |
| Water Pump | 2m × 2m | Shoreline-specific |
| Water Treatment | 4m × 3m | Offset tanks |
| Water Tank | 2m × 2m | Square |
| Water Return | 2m × 2m | Shoreline-specific |
| Conveyor | 1m × 1m | Single cell |
| Sorter | 1m × 1m | Single cell |
| Straight Pipe | 1m × 1m | Single cell |
| Pipe Junction | 1m × 1m | Single cell |

Review the approved machinery concept and model sheets before finalising these configurations.

Do not distort machinery designs merely to create irregular footprints.

The catalogue should define, per machinery family:

- Occupied cells.
- Bounding dimensions.
- Placement anchor.
- Collision geometry.
- Material ports.
- Fluid ports.
- Power connection positions.
- Special terrain requirements.
- Operational clearance requirements, where applicable.
- Compatible upgrade stages.

Existing model sheets remain the visual authority. Their generated dimensions should not be treated as engineering measurements.

Implement the catalogue so footprints can be adjusted without modifying placement or simulation logic.

## 8. Phase 5: Placement validation

Update the construction system to validate the complete rotated footprint.

Placement must reject machinery when:

- Any occupied cell lies outside the construction area.
- Any occupied cell overlaps incompatible existing infrastructure.
- Terrain requirements are not satisfied.
- Placement would intersect the player improperly.
- The machine is outside permitted construction reach.
- Machinery-specific placement conditions are not satisfied.

Placement must not be rejected merely because another entity occupies an unused cell inside the proposed bounding rectangle.

Measure interaction and construction reach against the nearest occupied part of the footprint. Use shared footprint, terrain and reach queries for worker validation, preview, picking and inspection. Preserve equipment, inventory and research requirements. The worker evaluates commands against current state and consumes equipment only after successful validation.

### 8.1 Extractors

Place any of the extractor’s nine occupied cells over the centred tile of exactly one live, unclaimed deposit. Resolve the deposit during validation and store its ID for production and snapshot validation. Preserve extraction rates, resource quantities and the existing ownership and depletion rules.

### 8.2 Shoreline infrastructure

Give pumps and returns a local intake or discharge position and facing. Transform the attachment with the machine and use the same world-space position on the water side of the edge for placement validation and environmental lake lookup. Validate land support across the supporting footprint. Preserve the chosen lake's existing ID and accounting.

## 9. Phase 6: Connection and logistics systems

### 9.1 Explicit connection points

Key each connection endpoint by entity ID and stable port ID. Use the same identifiers in commands, simulation, inspection and saves. For material and fluid links, require both ports to be on the same transformed construction-cell edge, face one another and have matching world-space height. Preserve existing per-port connection limits and resource compatibility.

Each functional port should define:

- Stable identifier.
- Local construction cell.
- Facing direction.
- Connection type.
- Input or output designation.
- Local connection height in metres above the foundation.
- Applicable resource restrictions.

An illustrative definition:

```json
{
  "id": "material-output-01",
  "type": "material",
  "direction": "output",
  "cell": [2, 0],
  "facing": "east",
  "heightMetres": 0.55
}
```

Standard material and fluid ports belong to occupied cells and sit at the midpoint of an exposed edge. Multiple ports can use different exposed edges along the same machine face. The catalogue defines which ports participate in existing production and network rules. Shoreline attachments and power terminals use their own placement or connection rules.

### 9.2 Material transportation

Conveyors and sorters occupy individual 1 m construction cells. Facing material ports connect automatically. A machine output can feed a conveyor on the tile it faces from any side. A conveyor delivers only through its configured exit, so a belt can pass alongside an input without feeding it. Inspection identifies each link by its port. The [transport catalogue](../design/transport-catalogue.md) owns the current routing rules.

### 9.3 Fluid transportation

Straight pipes and pipe junctions occupy individual 1 m construction cells. Use the same spatial port rules as material transport. Preserve the current pipe routing options, flow rates, treatment, overflow, equalisation and source accounting. Set buffer sizes as described in the transport balance below.

### 9.4 Power connections

Define power terminals as 3D machine-local positions. Apply the existing cable reach to the straight-line distance between transformed terminals. Draw the wire from those same endpoints. Cables remain outside ground-cell occupancy.

### 9.5 Transport balance

| Measure | 1 m grid target |
|---|---|
| Conveyor travel | 4 m/s. A 1 m straight piece takes 0.25 s, or five ticks at 20 Hz. Derive travel timing from physical path length. |
| Edge throughput | 2 items/s per edge. Retain the 0.5 s or ten-tick transfer interval, including the cooldown for a newly connected edge. |
| Straight-run storage | Two items per ordinary conveyor and 6 L per straight pipe, preserving storage per metre. Keep four items per sorter lane and 12 L per pipe junction. |
| Crafting and recovery | The existing conveyor and straight-pipe recipes each yield two pieces for the same inputs and work. Placing a segment consumes one piece. Halve the embodied and dismantling value per piece and raise those stack limits from 20 to 40. Sorters and junctions retain their per-device costs, yields and recovery. |

Preserve phase-start reservations, blocked-output recovery and sorter fairness. Verify that crafting and dismantling conserve material value, including when a machine or segment contains recoverable stock. Record any further balance changes separately.

## 10. Phase 7: Collision and clearance

Separate construction occupancy from physical collision.

### Construction footprint

Defines the ground cells reserved by machinery and prevents incompatible construction.

### Physical collision

Defines the geometry that physically obstructs player movement.

Use compound collision volumes where required by irregular machinery. Rotate their parts around the placement anchor and keep legitimate open space walkable where the player fits. Give native collider parts stable identities for save validation. Preserve conveyor and pipe traversal, and fit the prototype sorter's collider to its 1 m reservation.

### Operational clearance

Provides optional restrictions for moving or projecting machinery components.

Examples include:

- Wind turbine blade clearance.
- Solar panel overhangs.
- Moving extractor assemblies.
- Protruding intake or discharge pipes.

Operational clearance must be explicitly configured and visible during placement where it affects validity.

For the initial implementation, prefer conservative clearance rules over a complex vertical construction system.

Do not introduce mandatory maintenance corridors or arbitrary spacing requirements.

## 11. Phase 8: Construction interface

Retain the existing construction interaction model while improving feedback.

The placement preview must show:

- The selected machinery model.
- Its exact occupied construction cells.
- Its current orientation.
- Material input and output positions.
- Fluid connection positions.
- Special placement requirements where applicable.

Return the occupied cells, the invalid cells and a rejection reason from placement validation. Highlight only occupied or specifically affected cells. Provide a readable reason as well as colour and reserve space for the feedback so nearby controls stay anchored while the cursor or orientation changes.

Rotation should immediately update the preview and its validation. While placing an extractor, highlight live deposit tiles and explain that any occupied tile can cover one.

The 1m grid should be visible during construction but should not unnecessarily clutter normal gameplay.

Clicking any occupied cell must select the associated machine.

Dismantling must remove the entire entity and release all associated occupancy and connections.

Keep the existing recovery transaction and apply the per-piece values in the transport balance.

## 12. Phase 9: Machinery model integration

Establish a formal spatial contract for future machinery models.

Each machinery family should receive a technical top-down footprint reference containing:

- Physical dimensions in metres.
- Occupied construction cells.
- Model origin at the centre of local occupied cell `(0, 0)`.
- Forward along +Z in gameplay at zero rotation, with the Blender-to-game axis and scale conversion recorded.
- Ground contact at local Y = 0, with placement supplying the world foundation elevation.
- Material, fluid and power terminal coordinates in local X/Y/Z metres, including stable IDs and applicable facings.
- Collision envelope.
- Operational clearance.

All five upgrade stages must conform to the same spatial contract.

For machinery without upgrade stages, define a single universal spatial specification.

Use the approved Scrapworks model sheets as the visual reference.

Do not regenerate or replace approved concept artwork as part of this implementation.

Existing prototype models may be repositioned, resized or temporarily replaced with simple debug geometry to validate the construction system.

Final asset production remains a separate task.

## 13. Phase 10: World and save compatibility

### World preservation

Preserve the authored world size, origin, spawn, terrain, water bodies and obstacle geometry. Centre the visible deposits and their physical colliders on the construction grid at runtime. Verify that existing navigation and terrain decoration still use the authored space after projecting construction reservations.

### Save compatibility

Require a new game for the modular grid. Introduce gameplay snapshot version 4 and a new modular-grid content version. Keep the version 1 authored map format and schema 2 durable envelope. Classify compatibility by gameplay snapshot and content, since the exact authored map can still match.

Keep pre-grid revisions listed and exportable in their original format. Validate intact legacy exports at the stored envelope and payload boundary so backup downloads can bypass the current-world gameplay checks. Loading or importing a pre-grid save must show that the 1 m grid requires a new game before candidate worker reconstruction or any save writes. Existing revisions remain available for export and deliberate deletion.

Validate new-grid placements, occupancy, stable connection endpoints and collider ownership before activating a restored candidate. Rebuild occupancy from the validated entity placements. Keep the existing native physics validation and candidate replacement flow.

Existing world-version-4 saves remain playable after the cursor and deposit refinement. Validate the saved deposit transforms and native colliders before aligning the runtime deposits to the 1 m grid.

### Environmental balance

Changing construction resolution must not alter:

- Total water volumes.
- Resource deposit quantities.
- Pollution rates.
- Restoration rates.
- Environmental influence distances.
- Overall environmental health calculations.

Construction cell count must not become a substitute for physical area.

## 14. Phase 11: Performance

A 1m grid contains four times as many cells as a 2m grid across an equivalent physical area.

Avoid unnecessary full-grid processing.

Prefer:

- Indexed occupancy lookups.
- Cached rotated footprints.
- Localised placement validation.
- Shared coordinate conversion utilities.
- Dirty-region updates.
- Existing spatial partitioning systems.
- Single logical entities for multi-cell machines.

Do not introduce one rendered object or physics body per construction cell.

Capture the 2 m baseline and compare preview updates, simulation steps, movement, running logistics and save capture/restore timings locally. Use equivalent physical factory sizes, machine counts and route lengths. Include a representative larger factory and document any material regressions.

## 15. Phase 12: Testing and acceptance criteria

Use focused unit and component tests and bounded worker fixtures in the existing CI suites. Keep real-renderer, full and virtual gameplay, and performance diagnostics local and manually invoked. Follow the [CI runtime budget](../../AGENTS.md#ci-runtime-budget).

### Grid and geometry

- Both grids cover the same physical bounds. Picking behaves consistently at cell edges, including the negative world origin and the exclusive maximum bounds.
- Multi-cell rectangular machinery can be placed.
- L-shaped, T-shaped and other irregular machinery can be placed.
- Each of the four orientations transforms the occupied cells, collision parts, attachment positions and ports consistently. Four turns restore the original geometry with a fixed pointer tile.
- Machinery cannot be placed partially outside world boundaries.
- Overlapping occupied cells are rejected.
- Recessed cells remain buildable and walkable where there is clearance. Compound collider parts block the intended areas.

### Construction and interaction

- Placement previews accurately display occupied cells.
- Individual invalid cells are identifiable and rejection text updates without shifting adjacent controls.
- Placement cannot improperly intersect the player.
- Reach checks work for large machinery.
- Selecting any occupied cell resolves to the correct entity.
- Competing placements in the same worker tick give one accepted placement. A same-tick dismantle followed by a rebuild sees released cells and connections.
- Failed placement or dismantling leaves inventory, occupancy and topology intact.

### Infrastructure

- Single-cell conveyors and pipes function correctly.
- Connections align across all machine orientations. Opposing faces at the same X/Z location with incompatible height are rejected.
- Multiple ports on one machine face are independently addressable in commands, inspection and snapshots.
- Direct machine connections remain functional.
- Material sorting remains functional.
- Fluid transportation retains existing behaviour.
- Wires start and end at the terminals used for the 3D cable reach check.
- Compare equal-length straight runs for crafting cost, recovery value, unblocked conveyor travel time and steady throughput, and pipe storage and steady flow.

### Special machinery

- Any of an extractor’s nine tiles can claim exactly one live deposit. Competing claims are rejected.
- Rotated pump and return attachments resolve the intended lake, including sites where the attachment and anchor are separated. Supporting cells remain on land.
- Operational clearance restrictions behave consistently.
- Upgrade stages remain spatially interchangeable.

### Persistence and regression

- Save and restore preserve rotated multi-cell footprints, foundation elevation, port connections, native collision and operating-state continuation. The occupancy index is rebuilt and invalid saved overlaps are rejected.
- An intact pre-grid revision stays visible and exports in its original format. Loading or importing it reports the required new game before worker reconstruction or any storage write.
- Existing production and research systems remain functional.
- Existing environmental behaviour remains consistent.
- Existing automated tests pass after necessary fixture updates.

## 16. Prototype validation scenario

Create a developer test scene or equivalent fixture containing:

- A rectangular machine.
- An L-shaped machine.
- A second irregular machine.
- Several single-cell conveyors.
- Pipes and a junction.
- An extractor with a resource deposit.
- Shoreline machinery.
- A selection of occupied and restricted terrain cells.

The scenario must demonstrate that machinery can interlock without overlapping, that logistics can occupy recessed spaces, and that the player can navigate legitimate open areas.

Include both a loosely arranged factory and a compact factory using an equivalent selection of machinery.

Before settling provisional catalogue dimensions, verify on the shipped map that the first production layout fits, can connect to its deposit and power, and can operate. Use the separate compact fixture to exercise recessed construction cells and player clearance.

## 17. Out of scope

Do not introduce the following as part of this change:

- Free-angle machinery rotation.
- Multi-storey factory construction.
- Underground logistics.
- Elevated conveyor networks.
- Continuous heightfields, terrain editing, adjustable foundations, inclined transport pieces, rail routing, bridges and tunnels.
- Fluid pressure simulation.
- Mandatory maintenance corridors.
- Machinery breakdown or maintenance systems.
- Artificial compactness bonuses.
- New machinery production recipes.
- New research progression.
- Unrelated production balance changes.
- Final machinery asset production.
- Redesign of approved machinery concept artwork.

The implementation should establish foundations that allow these features to be considered independently in the future.

## 18. Recommended implementation sequence

1. Confirm the audit against the target branch and capture the 2 m performance baseline.
2. Derive construction coordinates and authored reservations. Introduce the flat ground query and shared placement transform.
3. Build an end-to-end slice with a rectangular machine and an irregular machine. Exercise rotated footprints, indexed occupancy, same-tick command ordering, compound collision, picking and preview feedback.
4. Add stable ports and geometry to material, fluid and power connections. Apply and verify the per-metre logistics balance.
5. Integrate the provisional catalogue, including deposit and shoreline attachments. Verify the shipped-map opening layout and the compact fixture before settling prototype dimensions.
6. Complete the new-game cutover, legacy export and new-grid save continuation checks.
7. Run regression and performance checks and update the Blender spatial references and owning technical documentation. Run `yarn docs:check` after editing the plan.

Keep intermediate implementation stages testable.

Do not defer integration and regression testing until every system has been rewritten.

## 19. Required documentation and deliverables

The completed implementation should include:

- Functional 1m construction grid.
- Data-driven machinery footprint system.
- Multi-cell placement and occupancy.
- Updated connection and logistics systems.
- Updated construction interface.
- Provisional machinery footprint catalogue.
- Technical spatial specification for future Blender assets.
- Prototype validation scene or fixture.
- Automated tests.
- Save compatibility documentation.
- Performance comparison.
- Updated design and technical documentation.
- Implementation report describing architectural decisions, known limitations and remaining work.

Record provisional machinery dimensions separately from approved final asset specifications.

## 20. Definition of done

The implementation is complete when players can construct and operate factories using machinery of varying sizes and irregular footprints on a 1m construction grid, with functioning logistics, accurate placement feedback, predictable collision and reliable persistence.

Players should be able to deliberately optimise their machinery layouts by interlocking footprints and routing logistics through available space, without being forced to do so.

Existing factory gameplay must remain functional, and the resulting spatial system must provide a reliable foundation for integrating the approved Scrapworks machinery models.
