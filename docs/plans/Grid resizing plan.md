# Scrapworks: Modular Construction Grid Implementation Plan

**Status:** Proposed for implementation  
**Scope:** Construction, machinery footprints, placement, logistics and associated simulation systems  
**Priority:** Before final machinery modelling and integration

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

Before implementation, inspect the active project and identify every system that assumes a 2m grid, rectangular footprint or single-cell machine.

Confirm the target branch and runtime architecture before making changes.

The audit must include:

- World grid and coordinate conversions.
- Construction placement.
- Machinery definitions.
- Entity occupancy.
- Movement and collision.
- Material transportation.
- Fluid transportation.
- Power connections.
- Machine selection and interaction.
- Construction previews.
- Terrain and world authoring.
- Environmental simulation.
- Resource deposits.
- Save/load and snapshot validation.
- Developer tools and test fixtures.
- Runtime machinery models.

Identify constants and assumptions expressed in grid cells rather than physical metres.

Record the affected systems and implementation approach before proceeding.

Do not simply change the existing grid size constant from 2 to 1.

## 5. Phase 2: Construction grid

### 5.1 Grid resolution

Introduce a construction grid using 1m × 1m cells.

All placeable machinery and logistics infrastructure should use this grid.

Preserve existing:

- Physical world dimensions.
- World origin.
- Player movement speed.
- Player dimensions.
- Interaction reach.
- Camera behaviour.
- Resource distribution.
- Environmental simulation scale.

The world must not physically shrink as a result of increasing construction resolution.

### 5.2 Environmental grid separation

Prefer maintaining separate construction and environmental grids.

| Grid | Resolution | Responsibility |
|---|---|---|
| Construction | 1m | Placement, occupancy, logistics and machinery footprints |
| Environmental | Existing resolution | Terrain classification, pollution, restoration, water bodies and environmental simulation |

Provide deterministic conversion between world positions and both grid systems.

Where environmental cells remain 2m × 2m, each environmental cell should correspond to four aligned construction cells.

Avoid increasing environmental simulation resolution unless the architecture requires it and the associated performance and balance implications have been assessed.

If the grids cannot reasonably be separated, preserve physical environmental quantities and rates when changing resolution.

### 5.3 Coordinate handling

Provide shared utilities for:

- World position to construction cell.
- Construction cell to world position.
- Construction cell to environmental cell.
- Footprint rotation.
- Footprint translation.
- Occupied-cell enumeration.
- Footprint bounds.
- Port coordinate transformations.

Use integer grid coordinates for placement and occupancy. Use physical world units for distances, collision and movement.

All coordinate transformations must be deterministic.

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
- Defined relative to a documented local anchor.

Validate footprint definitions when loading machinery content.

### 6.3 Rotation

Support four orientations:

- 0 degrees.
- 90 degrees.
- 180 degrees.
- 270 degrees.

Rotating a machine must transform its occupied cells, collision geometry, connection points and presentation consistently.

Define a stable anchor convention shared between gameplay and modelling.

Four consecutive quarter-turn rotations must return the machine to its original configuration without coordinate drift.

Do not introduce free-angle construction.

### 6.4 Occupancy tracking

Maintain an efficient lookup between occupied construction cells and entity IDs.

An entity occupying multiple cells remains a single logical entity.

All occupied cells must resolve to that entity for selection, inspection, interaction and removal.

Placement and dismantling must update occupancy atomically.

Avoid creating separate simulation entities for individual footprint cells.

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

Measure interaction and construction reach against the closest relevant part of the footprint rather than exclusively against its anchor.

Preserve existing equipment, inventory and research requirements.

The authoritative simulation must validate placement independently of the visual preview.

Inventory consumption and entity creation must occur only after successful validation.

### 8.1 Extractors

Replace single-cell deposit assumptions with an explicit extraction attachment location or drilling cell.

Extractors must still be associated with a valid resource deposit.

Allow the intended drilling portion of an extractor to overlap the deposit without allowing unrelated machines to do so.

Preserve resource quantities, extraction rates and deposit ownership rules.

### 8.2 Shoreline infrastructure

Water pumps and water returns must retain their shoreline placement requirements.

Define a specific local intake or discharge connection that must face or intersect an appropriate water cell.

The entire supporting machinery footprint must satisfy its land-placement requirements.

Rotate these special placement requirements with the machine.

Do not assume water is always adjacent to the machine's anchor.

## 9. Phase 6: Connection and logistics systems

### 9.1 Explicit connection points

Replace machine-side-only connection definitions with individually identifiable ports.

Each functional port should define:

- Stable identifier.
- Local construction cell.
- Facing direction.
- Connection type.
- Input or output designation.
- Physical connection height.
- Applicable resource restrictions.

An illustrative definition:

```json
{
  "id": "material-output-01",
  "type": "material",
  "direction": "output",
  "cell": [2, 0],
  "facing": "east"
}
```

Ports must belong to occupied footprint cells and face an exposed cell edge, unless explicitly designed as a special connection.

Support multiple independent ports along the same machine side.

Retain existing resource compatibility and processing rules. Adding spatial support for additional ports must not automatically introduce new production functionality.

### 9.2 Material transportation

Conveyors should occupy individual 1m construction cells.

Retain existing conveyor functionality, including straight sections, turns, sorting and explicit connections.

Connections must use transformed port coordinates rather than comparing machine anchors.

Adjacent compatible machines must continue to support direct connections where permitted.

Preserve the ability to identify individual connections when inspecting machinery.

### 9.3 Fluid transportation

Straight pipes and pipe junctions should occupy individual 1m construction cells.

Update fluid connections to use the same spatial port framework where practical.

Preserve existing water quality, capacity, flow, treatment, overflow and source-attribution behaviour.

Do not introduce a new fluid pressure simulation.

### 9.4 Power connections

Power connection points must use explicit machine-relative positions.

Update connection rendering and cable-distance validation to account for actual terminal positions.

Power cables should remain independent of ground-cell occupancy unless existing gameplay rules require otherwise.

### 9.5 Transport balance

Audit every logistics setting that implicitly depends on 2m segment lengths.

Halving conveyor segment length must not inadvertently halve or double conveyor speed or throughput.

Distinguish between:

- Travel speed in metres per second.
- Transfer throughput in items per second.
- Storage capacity per segment or network.
- Construction cost per metre.
- Simulation transfer timing.

Preserve existing gameplay behaviour over equivalent physical distances wherever practical.

Any intentional balance changes must be documented separately.

## 10. Phase 7: Collision and clearance

Separate construction occupancy from physical collision.

### Construction footprint

Defines the ground cells reserved by machinery and prevents incompatible construction.

### Physical collision

Defines the geometry that physically obstructs player movement.

Support compound collision volumes for irregular machinery where required.

Do not use a machine's complete bounding rectangle as an impassable collider when it contains legitimate open space.

Preserve existing conveyor and pipe traversal behaviour.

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

Valid cells should be clearly distinguishable from invalid cells.

When placement fails, highlight the specific obstructed or unsuitable cells and provide an understandable rejection reason.

Do not highlight unused bounding-box cells as occupied.

Rotation should immediately update the preview and its validation.

The 1m grid should be visible during construction but should not unnecessarily clutter normal gameplay.

Clicking any occupied cell must select the associated machine.

Dismantling must remove the entire entity and release all associated occupancy and connections.

Preserve existing resource recovery behaviour.

## 12. Phase 9: Machinery model integration

Establish a formal spatial contract for future machinery models.

Each machinery family should receive a technical top-down footprint reference containing:

- Physical dimensions in metres.
- Occupied construction cells.
- Model origin.
- Forward orientation.
- Ground elevation.
- Material connection coordinates.
- Fluid connection coordinates.
- Power terminal coordinates.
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

Maintain the existing physical world size and authored content positions wherever possible.

Audit:

- Resource deposit dimensions.
- Terrain boundaries.
- Authored obstacles.
- Water bodies.
- Player spawn locations.
- Environmental influence radii.
- Water capacity.
- Terrain decoration.
- Navigation and collision.

Where existing 2m footprints are converted to 1m construction footprints, preserve their physical area unless an intentional redesign is documented.

### Save compatibility

Review the active project's save compatibility policy before implementing migration.

If existing saves must be supported:

- Introduce an appropriately versioned save migration.
- Convert positions and footprints deterministically.
- Detect newly introduced overlaps.
- Preserve entity IDs, inventories, research, production state and connections.
- Reject impossible migrations rather than silently deleting or moving machinery.

If existing prototype saves are explicitly disposable, increment the appropriate world or save version and provide a clear incompatibility message.

Do not implement an elaborate migration system if the project's established compatibility policy does not require one.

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

Profile construction previews, large factories, movement, logistics and simulation performance.

Compare results against the existing implementation using equivalent physical factory sizes and machine counts.

Document any material performance regressions.

## 15. Phase 12: Testing and acceptance criteria

### Grid and geometry

- A 1m construction grid is functional.
- Physical world dimensions remain unchanged.
- Multi-cell rectangular machinery can be placed.
- L-shaped, T-shaped and other irregular machinery can be placed.
- All four orientations produce correct footprints.
- Four successive rotations return the original configuration.
- Machinery cannot be placed partially outside world boundaries.
- Overlapping occupied cells are rejected.
- Unoccupied cells within bounding rectangles remain available.

### Construction and interaction

- Placement previews accurately display occupied cells.
- Individual invalid cells are identifiable.
- Placement cannot improperly intersect the player.
- Reach checks work for large machinery.
- Selecting any occupied cell resolves to the correct entity.
- Dismantling releases every occupied cell.
- Failed placement does not consume inventory.

### Infrastructure

- Single-cell conveyors and pipes function correctly.
- Connections align across all machine orientations.
- Multiple ports on one machine side are distinguishable.
- Direct machine connections remain functional.
- Material sorting remains functional.
- Fluid transportation retains existing behaviour.
- Power connections use appropriate terminal positions.

### Special machinery

- Extractors require valid deposits.
- Water pumps require valid water access.
- Water returns discharge into appropriate water bodies.
- Operational clearance restrictions behave consistently.
- Upgrade stages remain spatially interchangeable.

### Persistence and regression

- Saving and loading preserves rotated multi-cell footprints.
- Occupancy is correctly reconstructed after loading.
- Invalid saved overlaps are rejected.
- Entity connections survive saving and loading.
- Existing production and research systems remain functional.
- Existing environmental behaviour remains consistent.
- Equivalent physical conveyor runs retain intended speed and throughput.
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

Use this scenario to evaluate placement usability before finalising machinery footprint dimensions.

## 17. Out of scope

Do not introduce the following as part of this change:

- Free-angle machinery rotation.
- Multi-storey factory construction.
- Underground logistics.
- Elevated conveyor networks.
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

1. Audit the existing architecture and capture baseline performance.
2. Implement construction-grid coordinate handling.
3. Implement variable footprint definitions and rotation.
4. Implement occupancy tracking.
5. Update authoritative placement validation.
6. Build the prototype placement scenario.
7. Update collision and interaction.
8. Implement explicit spatial connection points.
9. Update material, fluid and power networks.
10. Implement placement preview improvements.
11. Populate the provisional machinery footprint catalogue.
12. Update persistence and world authoring.
13. Complete regression and performance testing.
14. Update design and technical documentation.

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