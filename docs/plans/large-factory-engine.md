# Large factory engine

Approved 22 December 2026. Belts, machines and power move into a dedicated TypeScript engine that keeps its state in flat arrays and only works on things that change. The target is 1 million active entities at 20 ticks per second, using no more than 25 ms of each 50 ms tick on the reference PC (Ryzen 9 7900X3D). Rust, several workers and larger maps are outside this plan.

## Ownership

| Part                                            | State lives in                     | Moves in step |
| ----------------------------------------------- | ---------------------------------- | ------------- |
| Belts, sorters, merges                          | Engine                             | 2             |
| Machines, their stock and jobs, power networks  | Engine                             | 3             |
| Pumps, tanks, pipes, coal generators, batteries | Current code, called by the engine | 4             |
| Pollution and land health                       | Current code, fed totals           | Not planned   |
| Player, vehicles, deposits, dropped items       | Miniplex                           | Stays         |

The rest of the game uses one interface: place, remove, configure, transfer, step, inspect, list changes, save and load. Nothing outside the engine reads its arrays. Text IDs stay at the edges.

## Steps

Each step is its own pull request and leaves the game playable.

1. **Faster belt drawing.** Shared conveyor model, instanced items, batched arrows. Done; see below.
2. **Belts.** Flat arrays, one belt at a time. Saves and the interface stay as they are. In review; see below.
3. **Machines and power.** Machines sleep until something they wait for changes. Each power network keeps one work clock, so a shortage slows every job without visiting each machine.
4. **Water and generators.** The remaining utility machines move and the old code is removed. Water is timed first, because it was never prototyped.
5. **Send only changes.** Belts and machines that changed near the player, with totals and alerts for the rest.
6. **Compact saves.** Binary data per map region. Existing saves stop working and the 250,000-entity cap is lifted.

Joining belts into lines can follow step 2 if it passes the same checks. Steps 2 and 3 should land before power pylons, depot storage and deep extraction, which change the same rules.

## Matching the current rules

Steps 2 to 4 run the old and new code side by side on the same factories and commands, and compare the full saved state after every tick. Hand-built cases cover each belt, sorter, merge, job, recycler, extraction and removal rule; random factories add building, removal and power cuts. Results must be identical at full power. In a shortage a job may finish one tick earlier or later. The old code stays as a test reference until step 4. CI runs only small comparisons; large timings are local.

## Step 1 result

Each belt was 11 meshes and two materials, and every update searched the whole scene by name for every belt. Now:

- `ConveyorModels` owns one body and one pair of port markers. Each belt is a set of instances with its own transform, picking and shadow.
- `TransitItems` draws every item in transit as one thin-instanced box per item kind.
- `LineBatch` holds all arrows in one line mesh and all waiting marks in another.

Instances share visibility and overlay with their source. Deconstruct mode therefore tints a temporary copy of the targeted belt, and a belt between the camera and the player is no longer faded.

Measured on 22 December 2026 in cloud Chromium with a software renderer, 2,000 belts in view, medians of 3 updates and frames:

| 2,000 belts            | Before | After |
| ---------------------- | ------ | ----- |
| Update after each tick | 885 ms | 9 ms  |
| First build            | 2.4 s  | 0.2 s |
| Meshes                 | 24,172 | 6,442 |
| Draw calls per frame   | 37,139 | 1,061 |

At 10,000 belts an update takes 31 ms. Screenshots of 100 belts were identical, and at 2,000 belts 8 pixels differed.

Measured the same day on the reference PC's Radeon RX 6800 XT, with every belt in view and shadows on:

| Belts in view | Update before | Update after | Frame before | Frame after |
| ------------- | ------------- | ------------ | ------------ | ----------- |
| 500           | 9 ms          | 0.8 ms       | 46 ms        | 6.3 ms      |
| 2,000         | 170 ms        | 4.8 ms       | 174 ms       | 27 ms       |
| 10,000        | Not run       | 13 ms        | Not run      | 90 ms       |

2,000 belts in view still miss 60 frames per second. The remaining frame time has not been profiled; sorters are still drawn piece by piece.

## Step 2 result

[`BeltNetwork`](../../src/simulation/belt-network.ts) holds belts, sorters and their connections in flat arrays. Items and connections store the tick at which they are ready, so waiting costs nothing, and a target with nothing due is skipped. `TransportSystem` keeps commands, routes and the saved records:

- While a network runs, it owns belt state. Records are written back when something reads them: a save, an inspection, a command or a layout change.
- Building, removing or turning anything writes every record back and builds a new network at the next step. `invalidate()` requests it.
- Machines stay as objects until step 3. A belt fed by a machine is therefore checked every tick.

[`transport-parity.test.ts`](../../src/simulation/transport-parity.test.ts) runs random factories on this and on the original rules, kept in `tests/support/reference-transport.ts`, and compares all belt state, connections, machine stock and scrap deliveries after every tick. CI runs 10 factories. Set `TRANSPORT_PARITY_SEEDS=200` for a longer local check.

Measured on 22 December 2026 in a cloud container, medians. The full factory is storage, belts, fabricators and wind turbines:

| 20,000 entities          | Before | After  |
| ------------------------ | ------ | ------ |
| Belts only, each tick    | 70 ms  | 4.6 ms |
| Belts only, publishing   | 47 ms  | 16 ms  |
| Full factory, each tick  | 196 ms | 121 ms |
| Full factory, publishing | 43 ms  | 13 ms  |

Both versions ended with identical saved state. The rest of the full factory's tick is machines and power, which step 3 replaces.

The belt step alone, with every belt carrying as much as it can, averages 0.4 ms for 10,000 belts, 2.9 ms for 100,000 and 46 ms for 1 million in the same container. The original took 54 ms for 10,000. One million separate belts at full flow therefore exceed the whole 25 ms budget there. It has not been timed on the reference PC, and joining belts into lines remains the way to reduce it.

Changing the layout still costs time in proportion to the factory: about 60 ms at 10,000 belts and 0.7 s at 100,000. Placement needs to update only its neighbours before factories that large are playable.
