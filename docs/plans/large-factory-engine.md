# Large factory engine

Approved 22 December 2026. Belts, machines and power move into a dedicated TypeScript engine that keeps its state in flat arrays and only works on things that change. The target is 1 million active entities at 20 ticks per second, using no more than 25 ms of each 50 ms tick on the reference PC (Ryzen 9 7900X3D). Rust, several workers and larger maps are outside this plan.

## Ownership

| Part                                         | State lives in                     | Moves in step |
| -------------------------------------------- | ---------------------------------- | ------------- |
| Belts, sorters, merges                       | Engine                             | 2             |
| Machine jobs and power networks              | Engine                             | 3             |
| Machine stock                                | Entity records, read by the engine | Not planned   |
| Water in pipes                               | Engine                             | 4             |
| Tanks, water machines, generators, batteries | Entity records, read by the engine | 4             |
| Pollution and land health                    | Current code, fed totals           | Not planned   |
| Player, vehicles, deposits, dropped items    | Miniplex                           | Stays         |

The rest of the game uses one interface: place, remove, configure, transfer, step, inspect, list changes, save and load. Nothing outside the engine reads its arrays. Text IDs stay at the edges.

## Steps

Each step is its own pull request and leaves the game playable.

1. **Faster belt drawing.** Shared conveyor model, instanced items, batched arrows. Done; see below.
2. **Belts.** Flat arrays, one belt at a time. Saves and the interface stay as they are. Done; see below.
3. **Machines and power.** Machines sleep until something they wait for changes. Each power network keeps one work clock, so a shortage slows every job without visiting each machine. Done; see below.
4. **Water and generators.** The remaining utility machines move and the old code is removed. Water is timed first, because it was never prototyped. Done; see below.
5. **Send only changes.** Belts and machines that changed near the player, with totals and alerts for the rest. Done; see below.
6. **Compact saves.** Binary data per map region, and the 250,000-entity cap is lifted. In review; see below. The plan expected existing saves to stop working, but converting them proved simple, so they still load.

Joining belts into lines can follow step 2 if it passes the same checks. Steps 2 and 3 should land before power pylons, depot storage and deep extraction, which change the same rules.

## Matching the current rules

Steps 2 to 4 run the old and new code side by side on the same factories and commands, and compare the full saved state as they run. Hand-built cases cover each belt, sorter, merge, job, recycler, extraction and removal rule; random factories add building, removal and power cuts. Results must be identical at full power, apart from rounding in the last digits of times and energy. In a shortage a job may finish one tick earlier or later. The old code stays as a test reference while these steps are under way. The first change to the rules themselves should retire the reference it no longer matches. CI runs only small comparisons; large timings are local.

## Step 1 result

Each belt was 11 meshes and two materials, and every update searched the whole scene by name for every belt. Now:

- Belts share one body and one pair of port markers. [Every building is drawn this way since](#drawing-buildings-in-batches).
- `TransitItems` draws every item in transit as one thin-instanced box per item kind.
- `LineBatch` holds all arrows in one line mesh and all waiting marks in another.

A belt between the camera and the player is no longer faded.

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

2,000 belts in view still missed 60 frames per second: each belt was still three Babylon objects that were checked every frame.

## Step 2 result

[`BeltNetwork`](../../src/simulation/belt-network.ts) holds belts, sorters and their connections in flat arrays. Items and connections store the tick at which they are ready, so waiting costs nothing, and a target with nothing due is skipped. `TransportSystem` keeps commands, routes and the saved records:

- While a network runs, it owns belt state. Records are written back when something reads them: a save, an inspection, a command or a layout change.
- Building, removing or turning anything writes every record back and builds a new network at the next step. `invalidate()` requests it.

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

## Step 3 result

[`MachineSchedule`](../../src/simulation/machine-schedule.ts) decides which machines need a visit. `FactorySystem` keeps the rules, commands and saved records:

- A running job is only an end time on its network's work clock. The clock advances by the share of power supplied, so a shortage slows every job at once. A queue per network gives the next job to finish.
- A machine that waits for stock, for room or for its switch sleeps until a belt, a command or its own job changes that. A belt waiting on a machine sleeps in the same way.
- [`PowerNetwork`](../../src/simulation/power-network.ts) groups machines by cable once, instead of every tick, and keeps the running demand and the list of sources.
- Laboratories, pumps and other powered water machines depend on shared state, so they are still visited every tick. So are extractors that are not running, and smelters while they burn coal.
- Clocks count in steps of 2<sup>-32</sup> seconds, which add without rounding. A reloaded save therefore continues exactly as the original would have.
- Machine stock stays in the entity records. Sleeping machines cost nothing, so moving it would gain little.

[`machine-parity.test.ts`](../../src/simulation/machine-parity.test.ts) runs random factories with belts, building, removal, power cuts, shortages, coal power and research on this and on the original rules, kept in `tests/support/reference-factory.ts`. It compares the full state and interface summary at random ticks, because reading a record brings it up to date and would hide a stale one. 500 factories matched within 0.01%. CI runs 8; set `MACHINE_PARITY_SEEDS=200` for a longer local check.

The original left a rounding trace of charge in an emptied battery. For a tick or more, its machines counted as working on practically no power. The comparison ignores that status difference.

Measured on 22 December 2026 in a cloud container, medians, with the same full factory as step 2:

| Entities | Tick before | Tick after |
| -------- | ----------- | ---------- |
| 5,000    | 6.7 ms      | 1.3 ms     |
| 20,000   | 122 ms      | 7.7 ms     |
| 100,000  | Not run     | 22 ms      |

After 78 seconds of play, a 5,000-entity factory had the same saved state in both versions, to within rounding.

What is left at 100,000 entities, in the same container:

- Publishing each tick takes 62 ms and copying it to the page 288 ms. Step 5 replaces both and is now the main limit.
- Placing or removing a building costs about 0.5 s, nearly all of it rebuilding belts. Connecting a cable costs about 40 ms.

## Step 4 result

Water was the slowest part of a factory for its size. About 4,400 pipes used up most of the 50 ms tick, because every pipe was visited several times and the direction of flow was worked out again for every connection.

[`WaterNetwork`](../../src/simulation/water-network.ts) now moves the water. `EnvironmentSystem` keeps commands, lakes, treatment, weather and land health:

- Plain pipes in an unbroken run always hold equal water, so a run is one vessel. Its length no longer costs anything.
- The direction of flow depends on which feeds hold water. It is worked out once for each combination and reused until that changes.
- Buildings that water can move between form a basin. A basin in which nothing can move rests until something is added, taken or switched.
- Pipe records are written back when something reads them. Building or removing a water machine, or switching one, writes all of them back and starts again. Belts and other buildings leave the water alone.
- Pumps, treatment, greenhouses, generators and batteries keep their state in their records and are visited every tick, because they work every tick.

[`water-parity.test.ts`](../../src/simulation/water-parity.test.ts) runs random plumbing on this and on the original rules, kept in `tests/support/reference-environment.ts`. 300 layouts matched within 0.01%. CI runs 5; set `WATER_PARITY_SEEDS=100` for a longer local check. A second test proves that writing everything back and starting again changes nothing, so a reloaded save plays on exactly.

Water that sloshes between a junction and its neighbours multiplies a rounding difference every tick, under the original rules too. The comparison therefore copies the original's water across when the two drift apart by more than a billionth.

Measured on 22 December 2026 in a cloud container, medians, with every pump, treatment plant and greenhouse running:

| Pipes  | All entities | Tick before | Tick after |
| ------ | ------------ | ----------- | ---------- |
| 4,400  | 5,901        | 44 ms       | 12 ms      |
| 17,600 | 23,601       | 260 ms      | 30 ms      |

Of the 30 ms, water takes 9 ms and the whole factory 16 ms. Most of the rest is collision physics.

Two scans outside the water rules also went: the tutorial looked through every machine for the first extractor and recycler on every tick, and checking a save compared every pipe connection with every utility.

## Step 5 result

Every tick used to send the whole factory to the page: every belt and its items, every connection and every alert. At 100,000 entities that took 15 times as long as the 50 ms tick allows. A tick now sends [`FactoryUpdate`](../../src/contracts/factory.ts), which holds the totals and what has changed:

- An item on a belt is sent with the tick at which it reaches the end. The page works out where it is, so a moving item is not a change. A belt is sent when an item enters or leaves it, or when its state or settings change.
- [`BeltWindow`](../../src/simulation/belt-window.ts) sends only belts and sorters within about 100 m of the player, in chunks of 16 m. Items and exit arrows farther away are not drawn. The belts themselves still are.
- [`ListTracker`](../../src/simulation/list-tracker.ts) sends cables, pipes, belt connections and network members only when something is built, removed or connected. It compares lists by identity first, so code that changes one must replace the array.
- Machine alerts and jammed belts cover the whole map. A factory with more than 4,096 machines or belts is checked in shares, so an alert there can take up to a second to appear.
- [`FactoryCache`](../../src/session/factory-cache.ts) puts the summary back together on the page. Unchanged lists keep the same array, and the drawing code skips those.

`machine-parity.test.ts` and `water-parity.test.ts` now also apply every publication to a cache and compare it with the factory's full summary, on every tick. `transport-parity.test.ts` compares the published belts with the original rules. 310 random factories matched.

Measured on 22 December 2026 in a cloud container, medians, with the same full factory as step 2:

| Entities | Sent each tick, before | After  |
| -------- | ---------------------- | ------ |
| 20,000   | 123 ms                 | 4.4 ms |
| 100,000  | 768 ms                 | 9.8 ms |

These add up collecting the changes, copying them and applying them on the page. For the second column the player stands inside the factory. The first does not depend on where the player is.

What is left:

- The tick itself takes about 19 ms at 100,000 entities.
- Building or removing anything still rebuilds belts, and now compares every connection as well.
- The page kept separate meshes for every building on the map, near or not. [Batched drawing](#drawing-buildings-in-batches) removed that cost.

## Step 6 result

A save used to be one large object. The worker built it, the browser copied it to the page and again into storage, and it held the whole authored map as well. The size check on loading refused anything from about 25,000 entities.

- [`packed-data.ts`](../../src/core/packed-data.ts) turns plain data into compact bytes and back without changing a value. Repeated text and record shapes are written once.
- [`saved-world.ts`](../../src/core/saved-world.ts) splits a world into the player, the world totals, the physics state and one part for each 64 m square of the map that has something in it. Each part can be read without the others, which later work on regions needs. A save holds the map's key and not the map.
- The worker packs, unpacks and checks. The page only passes the bytes on.
- IndexedDB keeps each square in its own row, because Chrome refuses a single value above about 128 MB.
- A backup is one compressed `.scrapworks` file. JSON backups made before this step still import.
- Saves from before this step are converted when they are read. The stored revision stays as it was until the game saves again, and exporting it gives the original JSON.
- The entity limit is now 16.8 million (`MAX_ENTITIES`), which only guards against damaged data.

Checking a save also compared every belt cursor with every other. At 100,000 entities that took 11 s of the load, and it is gone.

Measured on 22 December 2026 in Node in a cloud container, single runs of a full belt factory:

| Entities  | Pack   | Unpack | Check and rebuild | Stored | Backup file |
| --------- | ------ | ------ | ----------------- | ------ | ----------- |
| 20,000    | 0.10 s | 0.10 s | Not timed         | 2.6 MB | 0.5 MB      |
| 100,000   | 0.5 s  | 0.4 s  | 3.1 s             | 14 MB  | 2.4 MB      |
| 300,000   | 1.6 s  | 0.8 s  | 10 s              | 39 MB  | 6.5 MB      |
| 1,000,000 | 9.2 s  | 6.3 s  | 58 s              | 129 MB | 21 MB       |

Before this step, copying a 100,000-entity world out of the simulation and across to the page took about 2.5 s, against 0.5 s to pack it now. At 20,000 and 100,000 entities the original and the reloaded factory were identical after 50 more ticks. The production build in Chromium also imported, loaded, saved and exported a 100,000-entity factory on the Release Basin map.

What is left:

- The simulation waited while a save was packed, about half a second at 100,000 entities. [Saving without a pause](#saving-without-a-pause) replaces that.
- Loading is dominated by checking and rebuilding, not by the format. A million-entity factory takes about a minute.
- The physics state is a single value. It reaches Chrome's limit at roughly 3 million entities.

## Saving without a pause

The factory used to stand still while a save was packed. It now stops only while what changes is copied, and packing happens elsewhere.

- The simulation sends the parts that last to a separate save worker ahead of time, a small share after each update: where buildings stand, belt turns and filters, and the belt, power and pipe connections ([`save-follower.ts`](../../src/simulation/save-follower.ts)).
- Buildings that are added, removed or set differently are reported to it, so a save doesn't look at the others. It also keeps going round all of them, so a change that nobody reported is still sent within a minute.
- Machine stock and jobs are copied into flat arrays a few machines at a time, after each one is visited or its stock changes ([`machine-copy.ts`](../../src/simulation/machine-copy.ts)). A running job needs nothing until the save, which works out how far it is.
- At a save it copies the rest: those arrays, belt contents, totals, land ([`totals-copy.ts`](../../src/simulation/totals-copy.ts)), the player and what moves in the physics world. Colliders are not saved; loading builds them from the buildings.
- The save worker joins the copy to the parts it holds and packs the world ([`save-assembler.ts`](../../src/simulation/save-assembler.ts), [`save.worker.ts`](../../src/workers/save.worker.ts)). It keeps those parts packed, which takes a fifteenth of the memory that records do.
- If the save worker fails, that save fails with a message, and the next one sends everything to a new worker.

Random factories compare each save with a whole copy, with and without parts sent ahead. The factory continues exactly after a load. Loose objects settle afresh and can end up a few millimetres away.

Measured on 23 December 2026 in Node in a cloud container, in a mixed factory of belts, fabricators, storage and turbines:

| Entities  | Packed in one go | Packed elsewhere | Copied as it changes | Save file before | Save file now |
| --------- | ---------------- | ---------------- | -------------------- | ---------------- | ------------- |
| 100,000   | 0.5 s            | 0.06–0.13 s      | 8–15 ms              | 19 MB            | 9 MB          |
| 1,000,000 | 9 s              | 1.2–1.7 s        | 60–80 ms, see below  | not measured     | not measured  |

The first three columns of times are how long the factory waits: before the save worker, with it, and now. An update takes 50 ms at normal speed, so at 100,000 entities a save fits inside one. The first save or two take up to 30 ms, until the browser has optimised that code. Copying machines as they change adds about 0.2 ms to most updates at that size. Loading takes as long as before, about 4 s at 100,000 entities.

At a million entities the browser may also collect garbage during a save, because the copy is about 60 MB. In the measurements that brought the whole wait to about 0.3 s. That factory took about 0.25 s for every update in the same container.

What is left:

- Just after loading, the save worker has nothing yet. It catches up in about 10 seconds at 100,000 entities and a minute at a million. A save before then copies more: 0.4 s in Chromium at 100,000 entities.
- While it packs, the save worker unpacks the parts it holds. That takes roughly another 150 MB at 100,000 entities and 1.4 GB at a million.
- Water buildings, laboratories and smelters change on every update, so they are copied at the save itself.

## Drawing buildings in batches

Every machine used to be up to a dozen meshes, and a belt was three. Babylon checks each mesh every frame and draws most of them twice, once for the shadow, so the main thread ran out of time long before the graphics card did.

- [`BuildingBatches`](../../src/game/views/building-batches.ts) merges each building shape into one model and draws every copy of it in a 64 m map square with one call, plus one for the port arrows. Belt turns, pipe corners and junction arrows are shapes of their own.
- Buildings in a batch have no meshes to click. `pick` tests a ray against the shared model instead, and matches Babylon's own picking.
- A building gets its own meshes only while something needs them: fading in front of the player, or the tint in deconstruct mode.
- Water pumps and water returns fit their pipe to the bank one by one, so they are still drawn separately.

Measured on 23 December 2026 on the reference PC (Radeon RX 6800 XT, Ryzen 9 7900X3D, Chrome 159) at 1920 x 1080 with medium shadows, two runs each, camera fully zoomed out:

| Buildings    | Draw calls before | Draw calls now | Frame before | Frame now  |
| ------------ | ----------------- | -------------- | ------------ | ---------- |
| 500 mixed    | 1,839             | 130            | 13–14 ms     | 0.9–2.0 ms |
| 2,000 mixed  | 6,186             | 195            | 54–76 ms     | 1.5–1.6 ms |
| 2,000 belts  | 105               | 105            | 17–20 ms     | 1.2–2.0 ms |
| 10,000 mixed | not measured      | 330            | not measured | 3.9–7.9 ms |

At 10,000 buildings, a frame that also applies a simulation update takes 7.5–14 ms of main-thread time. 60 frames per second allows 16.7 ms. The factory in this benchmark is synthetic and has no wires or water flowing. [How to run it](../../tools/render-bench/README.md).
