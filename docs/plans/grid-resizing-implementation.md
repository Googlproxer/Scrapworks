# Modular construction grid implementation

The [grid resizing plan](<Grid resizing plan.md>) uses a 1 m construction grid over the existing authored world. The map shipped at the time, now a test fixture, exposes 40 × 40 construction cells over 20 × 20 authored 2 m cells. Both grids start at (−10, −10) m and cover 40 × 40 m. Construction commands carry integer anchors and quarter turns. Rendering converts world metres to Editor centimetres.

## Implementation decisions

- Authored blockers project onto the construction grid by area. Each deposit reserves one construction tile and centres its visible model and live collider on that tile. The environment uses the authored grid for terrain, lake identity, restoration and other spatial accounting. A foundation samples the current flat ground surface and stores the chosen elevation.
- The [spatial catalogue](../design/machinery-spatial-contract.md) defines each family’s occupied cells, collision parts, attachments, ports and clearance. Indexed occupancy and stable rotations let a recessed cell accept other machinery or infrastructure. Construction reserves solar overhang clearance independently from physical collision.
- The worker applies accepted placements and removals in command order. Inventory, occupied cells and links change together. Native collision synchronizes at the physics boundary. Preview, picking and inspection use the same spatial contract as worker validation.
- Any of the extractor’s nine occupied cells can claim a live deposit. The preview highlights deposit tiles and measures reach from the nearest occupied cell. Rotation keeps the footprint centred around the pointed tile and translates to the stored model anchor. Pump and return attachments sample the water-side position after the machine’s rotation. Material and fluid endpoints use stable IDs and aligned edges at matching heights. Power measures in 3D from the terminals used by Babylon.
- Conveyor assemblies and straight-pipe assemblies each yield two pieces for the former 2 m recipe cost and work. The embodied scrap and dismantle value per piece are halved. Conveyors carry two units per metre and straight pipes carry 6 L per metre. Sorters retain four units per lane and pipe junctions retain 12 L.
- Material links now follow placement and the conveyor’s configured exit. Direct connections and side-fed conveyor intakes work automatically. An adjacent belt can pass a machine input while continuing to its next tile. The inspector displays the active links and retains the controls for changing conveyor paths and sorter filters.
- Version 4 gameplay and `modular-grid-1` use the existing schema-2 envelope, authored map format and native physics format. The original cutover from 2 m construction requires a new game. Existing 1 m saves continue with their inventory, world progress, machine locations and networks. The worker verifies their saved native colliders before centring older deposits. Intact pre-grid revisions remain listed and exportable with their original payloads.

## Local qualification

The [shipped-map fixture](../../tools/grid-resizing-check.ts) placed a wind turbine, extractor, stepped recycler and Basic Fabricator through the worker’s normal commands. The player walked to operating and construction positions, the extractor used the authored starting deposit, and the connected factory made a mechanical part. At tick 886 the fixture captured native state and replayed both branches for 500 ticks, comparing the complete resulting captures.

The [compact transport fixture](../../src/simulation/transport.test.ts) places a fabricator in the recycler’s recess and connects the extractor feed, sorter and a separate return line. The [construction regressions](../../src/simulation/construction.test.ts) exercise rotated geometry, clearance, simultaneous placement/recovery, native continuation, differing port heights and rotated shoreline attachments. The fluid fixture measures 8 L/s through a 2 m run of two straight pipes and verifies that the run stores 12 L. The [save regressions](../../src/persistence/gameplay-save.test.ts) exercise original-format export and preflight rejection of legacy Load and Import.

The [paired layouts](../../src/simulation/construction.test.ts) use the same rectangular fabricator, stepped recycler, laboratory, extractor, shoreline pump, conveyors, pipes and junction in both layouts. They validate the deposit, terrain restrictions and both sets of terminal alignments. The compact layout fits the same equipment in a narrower area by routing a pipe through the recycler’s recess. The separate movement regression drives the native player capsule into an open recess and verifies that the solid part still stops movement.

A separate geometry pass validated the placement and connections of all 53 structures in the updated shipped-map factory, transport and restoration diagnostic layouts. Local automated verification passed 255 Node gameplay tests, 345 focused Chromium tests, 109 real-renderer tests, 99 tooling tests and the module worker smoke fixture. The production bundle, strict TypeScript checks, lint and documentation checks passed locally.

A controlled save in the production Chromium build exercised an out-of-reach preview, two rotations to a valid site, paid placement, inspection from a non-anchor cell, Save and Continue. It retained the angle and anchor after reload. The local capture is `tmp/grid-resizing/rotated-placement.png`.

The production Chromium route passed from an earned opening checkpoint. It used only equipment and resources gathered or crafted through normal play. The route placed eight buildings on the shipped map, wired eight connections through the toolbar, made four Basic Research Kits and unlocked Sorting and Conveyors with two powered laboratories. After Save and Continue, a new save contained the same machine IDs, wiring and toolbar assignment. The desktop and mobile AXE checks passed. The local receipt and captures are under `tmp/factory-browser-resume/`. A separate production-browser research fixture verified queue changes and retained partial research work through IndexedDB reload.

The follow-up Chromium verification loaded a world-version-4 save made before the placement changes. It confirmed that a deposit renders at its tile centre and an extractor aimed at the same tile keeps its preview centred through four turns. Standing in reach of the nearest edge, the player placed the extractor with the deposit beneath a corner tile. Save and Continue retained the placement and deposit binding.

The automatic logistics check in production Chromium loaded saves with unwired layouts. An extractor fed the adjacent recycler before conveyor research. In the belt layout, scrap entered through the side and continued past the recycler into the next belt. Changing the exit to face the recycler immediately rebuilt the route, and its next transfer reached the recycler. Both scenarios used the normal Continue, inspection and save controls.

### Straight transport balance

Both columns describe a 2 m route. The previous grid used one segment. The modular grid uses two segments. The [material fixture](../../src/simulation/transport.test.ts) measures travel from the first piece to the receiving machine and verifies steady delivery. The [water fixture](../../src/simulation/environment.test.ts) checks steady flow and storage through two straight pipes.

| Measure                                   | Previous grid         | Modular grid          |
| ----------------------------------------- | --------------------- | --------------------- |
| Conveyor assembly inputs and work         | 1 plate + 1 part, 4 s | 1 plate + 1 part, 4 s |
| Conveyor dismantle recovery, empty        | 6 scrap               | 6 scrap               |
| Conveyor unblocked travel and steady flow | 0.5 s, 2 units/s      | 0.5 s, 2 units/s      |
| Conveyor transit storage                  | 4 units               | 4 units               |
| Pipe assembly inputs and work             | 1 plate, 4 s          | 1 plate, 4 s          |
| Pipe dismantle recovery, empty            | 2 scrap               | 2 scrap               |
| Pipe storage and steady flow              | 12 L, 8 L/s           | 12 L, 8 L/s           |

### Performance comparison

The 2 m baseline came from `24d2deb` and the 1 m samples use the implementation working tree. Both ran locally on a Ryzen 9 7900X3D with Node 26.13.0. Preview timings reuse the indexed occupancy snapshot, as the application does between building publications. Movement and step timings report p95. Capture and restore timings are single observations from the same workload run.

| Workload                                              | Metric            |              2 m |              1 m |
| ----------------------------------------------------- | ----------------- | ---------------: | ---------------: |
| Preview with 1,000 existing buildings                 | Validation p95    |         0.111 ms |         0.005 ms |
| Native movement in the empty control                  | Step p95          |         0.057 ms |         0.061 ms |
| 1,000 machines with active jobs                       | Step p95          |          4.64 ms |          4.86 ms |
| 1,000 machines with active jobs                       | Capture / restore | 21.71 / 30.93 ms | 25.10 / 34.13 ms |
| 2,000 m of conveyor routes with 334 moving/held units | Step p95          |         10.18 ms |          3.12 ms |
| 2,000 m of conveyor routes                            | Publication p95   |          2.76 ms |          5.39 ms |
| 2,000 m of conveyor routes                            | Capture / restore | 13.16 / 34.58 ms | 21.57 / 49.55 ms |

The largest transport comparison uses 1,000 old segments and 2,000 modular segments to hold route length constant. Linear endpoint validation and grouped outbound links reduce compute time. The denser topology increases publication and save/restore costs. Repeat these checks on target hardware for rendering and device-dependent frame cadence.

### Running the fixtures

Build or export the authored scene, then run the following locally. The qualification tool takes an optional path to an extracted checkout of the 2 m baseline. The two benchmark entry points accept output paths and write timing receipts under `tmp/` by default.

```sh
node tools/grid-resizing-check.ts
node tools/factory-bench.ts tmp/grid-resizing/1m-factory.json
node tools/transport-bench.ts tmp/grid-resizing/1m-transport.json
```

Full gameplay, renderer and performance diagnostics remain local. The CI workflow uses its existing focused browser, Node and worker-fixture commands.

The local earned factory diagnostic can resume from a version-4 opening checkpoint containing an assembled MiniFab and no placed machinery. Use `node tests/acceptance/opening-browser.ts --virtual-time --resume-factory=<checkpoint.json>` after building with production stats. The route saves `earned-factory-ready.json` in its output folder before placing the first machine, so the construction stage can be retried from the earned equipment.
