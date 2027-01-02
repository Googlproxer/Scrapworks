# Progression expansion

Updated 22 December 2026. This guide records the agreed direction for growing Scrapworks beyond the opening factory, what is built so far, and the planned research tree. The [resource catalogue](../../src/content/resources.ts) owns resource names and balance; the [world contract](../../src/contracts/world.ts) owns the list of resource IDs.

## Direction

The playtest showed that a very small factory unlocks the whole research tree quickly. The agreed direction (19 December 2026) is geography-led progression, in the spirit of Factorio and Satisfactory:

- Starting resources are limited in quantity or speed. Exotic resources lie further afield, in other regions of very large worlds.
- Materials flow back to the main base. Many outposts exist for restoration rather than endless expansion.
- Some key resources need restoration before they can be extracted, so restoration becomes part of factory building rather than only "find space, set up a greenhouse".
- Low-water regions need water logistics before restoration can start there.
- Trains carry water out to outposts and bring exotic resources back. Small vehicles handle exploration, early low-volume logistics and hard-to-reach places until rail arrives.
- Research kits come in tiers, and every tier after the first needs materials from another region.
- Fun matters more than playtime targets; the design sets no time budgets.
- Coal is not optional in the early and mid game (agreed 19 December 2026). It supplies large amounts of power and the carbon that turns iron ore into steel plates, at a heavy cost to restoration nearby. The Smelter itself is electric. Late-game research replaces coal as the carbon source and removes that pollution.

The active map, Release Basin (1,024 × 1,024 m), hosts the regional resources. It replaced the smaller Fernwater Basin test map.

## Regional resources

| Resource | ID | Solid value | Region | Opens |
| --- | --- | --- | --- | --- |
| Mixed scrap | `scrap` | 1 | Everywhere | From the start |
| Coal | `coal` | 0 | Coal basin | From the start |
| Iron ore | `iron-ore` | 2 | Rocky outskirts | From the start |
| Copper ore | `copper-ore` | 2 | Rocky outskirts | From the start |
| Silica | `silica` | 1 | Dead wetland | At 50% land health |
| Lithium salt | `lithium-salt` | 2 | Dry salt flat | At 30% land health |
| Tourmaline | `tourmaline` | 3 | Remote highlands | From the start |

Every resource is an ordinary item: it stacks in the bag and buffers, extractors and salvage produce it, and it counts towards extraction history. Solid values follow the material-conservation rule, so later recipes that consume these resources must preserve value. Values are provisional until the tiered recipes exist.

Map authors place deposits of any resource as `Deposit` markers ([world markers](../../tools/world/README.md)) or with the Terrain Lab layout editor ([standalone authoring](standalone-world-authoring.md)). Release Basin places two deposits of each ore, six of scrap and five of coal.

## Restoration-gated deposits

A deposit of a gated resource starts sealed. It opens once the average land health within 8 m of its centre reaches the resource's threshold. The simulation checks sealed deposits at the environment cadence (every 20 ticks). Opening is recorded once in the deposit's save data (`opened: true`) and later pollution never reseals it, so a player cannot lose access to an outpost they have already restored.

An opened deposit's flow still follows the land (decided 20 December 2026). Each extraction job measures the land health around the deposit when it starts. Below the opening threshold, the job runs at health ÷ threshold of the normal rate, down to a 10% trickle on dead land (`depositFlow` and `MIN_DEPOSIT_FLOW` in the resource catalogue). The extractor shows the **Land damaged** status, which appears in the problems list, and the inspector suggests restoring the land nearby. The job saves its flow, so a save continues at the same rate. Hand salvage keeps its normal pace, which is already slow.

While a deposit is sealed:

- Salvage is refused with "Restore the land around this deposit before salvaging it."
- An extractor can still be built on it, so players can prepare the site. It waits with the **Needs restoration** status, which appears in the problems list, and the inspector explains that nearby greenhouses or scrubbers will open the deposit.
- The renderer tints the deposit towards a dull grey; it returns to its resource colour when it opens. Deposit colours are placeholders until the resource art exists.

## Coal in the early and mid game

The opening factory stays renewable. After it, coal becomes the main power source and the carbon for steel. New games use the `regional-progression-1` content version, which carries these rules in `REGIONAL_ENERGY_RULES` ([environment catalogue](../../src/content/environment.ts)). Saves made before it keep `opening-progression-1` and the prototype rules, so their generators, pollution and research tree do not change under them.

| | Prototype rules (older saves) | Regional rules (new games) |
| --- | --- | --- |
| Coal power research | Optional side branch | Main line; Ore smelting needs it |
| One generator | 12 kW, about 100 basic machines | Unchanged: runs a medium factory, Electric Smelters included |
| Coal burned at full output | 1 every 42 s; one extractor feeds about 80 generators | 1 every 4 s; one extractor feeds about 8 |
| Water at full output | 2.4 L/s | Unchanged |
| Pollution at full output | 7.2 a second, within 6 m | 144 a second, within 20 m |
| Building a power plant | Possible with sorters and junctions, but coal use is too low to need it | A row runs off one belt and one pipe: a sorter beside each generator sends coal in (coal-filtered lane) and passes the rest on, and pipe junctions split the water |

The pollution radius is the Manhattan distance over which every polluting source spreads its emissions on landscape maps, so in new games it also widens the reach of any other emitter. Raw water still doubles a generator's emissions and Pollution mitigation still cuts them by 40%.

A large plant scales like a Satisfactory manifold and can reach very high output from a big enough coal field and water source, at the cost of making restoration nearby very difficult. Power keeps today's units (decided 19 December 2026): a big plant grows by adding generators, not by rescaling the numbers towards gigawatts. Coal deposits on larger maps should be large but finite.

Smelting comes in two stages (agreed 20 December 2026). Both smelters are 3 × 3 m with the Medium Fabricator's belt ports, and smelting cannot run by hand, in the MiniFab or in a fabricator.

| | Coal-fired Smelter | Electric Smelter |
| --- | --- | --- |
| Technology | Ore smelting: Coal power and Extraction, 15 Basic kits | Electric smelting: Ore smelting and Advanced fabrication, 20 Basic and 20 Survey kits |
| Built from | 8 plates, 2 mechanical parts | 6 plates, 2 mechanical parts, 2 electrical parts, 2 circuit boards |
| Power | 60 W for its blower; the heat comes from coal | 1.5 kW |
| Steel plate, every 2 s | 4 iron ore + 4 coal → 4 plates | 2 iron ore + 1 coal → 2 plates |
| Copper coil, every 2 s | 4 copper ore + 2 coal → 2 coils | 2 copper ore → 1 coil |
| Pollution at full speed | 576 a second making steel, 288 making copper | 144 a second making steel; copper is clean |

The coal-fired Smelter makes twice as much per machine, about eight times the plate rate of a recycler line, but burns a coal of fuel per batch on top of steel's carbon. The Electric Smelter replaces it to cut pollution: steel still needs 1 coal of carbon per 2 plates, and copper needs none.

Only the coal a recipe consumes pollutes: 288 for each coal, whether carbon or fuel, spread over the job (`smeltingPollutionPerCoal`). An Electric Smelter making steel at full speed pollutes like a generator at full output, softened by Pollution mitigation. An idle smelter does not pollute.

Late in the tree, biochar replaces coal as the steel's carbon and removes that pollution (decided 20 December 2026). Biochar comes from restored land, so clean steel depends on restoration. The biochar recipe and the machine that makes it are not designed or built yet. All values are provisional.

## Advanced fabrication and the Survey kit

The regional catalogue adds the first tiered kit. **Advanced fabrication** (Medium fabrication and Laboratory research, 20 Basic kits) unlocks the **Advanced Fabricator**, a 4 × 3 m machine built from 8 plates, 4 mechanical parts and 4 electrical parts. It draws 150 W, takes belts on four sides like the recycler, and runs recipes with three or four distinct inputs, which also lets it assemble three-input equipment such as recyclers. Its parts chain needs copper from the outskirts:

| Item | Recipe | Made in | Solid value |
| --- | --- | --- | --- |
| Copper coil | 4 copper ore + 2 coal → 2, or 2 copper ore → 1, 2 s | Coal-fired or Electric Smelter | 4 |
| Frame | 3 plates, 4 s | Basic Fabricator, by hand or MiniFab | 6 |
| Gearbox | 1 frame + 2 mechanical parts, 6 s | Medium Fabricator, by hand or MiniFab | 14 |
| Circuit board | 2 electrical parts + 1 copper coil, 6 s | Medium Fabricator, by hand or MiniFab | 12 |
| Survey research kit | 1 gearbox + 1 circuit board + 1 frame, 12 s | Advanced Fabricator only | 32 |

Copper itself needs no coal (decided 19 December 2026); only the coal-fired Smelter burns coal to make it faster. Electric smelting and [Heated greenhouses](#heated-greenhouse) were the first technologies to spend Survey kits, followed by [Depot storage](#depot-storage) and [Deep extraction](#deep-extraction).

Tier 1 kit technologies now cost more Basic kits, each carrying 10 s of field work: Sorting logistics 10, Energy storage 15, Water treatment 20, Greenhouse restoration 30, Coal power 20, Pollution mitigation 25, Ore smelting 15, Advanced fabrication 20, Power pylons 10 and [Canisters](#canisters) 15. Older saves keep their prices.

## Heated greenhouse

The second [greenhouse tier](exploration-and-regional-goals.md#the-wall-and-the-way-past-it) is the first reason to leave the start zone that shows on the land itself. **Heated greenhouses** (Greenhouse restoration, Ore smelting and Advanced fabrication, 20 Basic and 20 Survey kits) unlocks it. Both the kits and the building need copper.

| | Greenhouse | Heated greenhouse |
| --- | --- | --- |
| Built from | 8 plates, 3 mechanical parts, 3 electrical parts | 4 frames, 4 mechanical parts, 8 copper coils, 2 circuit boards |
| Reach | 16 m, about 800 m² | 24 m, about 1,800 m² |
| Restoration work | 70 points/s | 160 points/s |
| Time to fully restore the circle | 4 min 40 s | 4 min 28 s |
| Power and water | 180 W, 0.2 L/s | 360 W, 0.4 L/s |

- It has the same 4 × 3 m footprint and connections as the first greenhouse, so it can replace one on the same site. The first is returned whole, its garden stays, and the new one grows a larger garden over it.
- Double the power and water for 2.25 times the land makes it cheaper to run for each square metre.
- Any of the usual assembly routes can build it: by hand, in the MiniFab or in the Advanced Fabricator.
- It works in existing saves that use the regional catalogue. Older saves keep their own tree.

The times come from running the landscape health rules for one always-supplied greenhouse on open, flat land. All values are provisional.

## Glasshouse

The **Glasshouse** is the third [greenhouse tier](exploration-and-regional-goals.md#the-wall-and-the-way-past-it), chosen by Simon on 27 December 2026 as the first thing [Ecology kits](#the-nursery-and-the-ecology-kit) pay for. **Glasshouses** (Heated greenhouses and Horticulture, 40 Basic, 40 Survey and 40 Ecology kits) unlocks the building and its glass. Silica pays for it twice, in the kits and in the panes, and silica only comes from land that is already half restored.

| | Heated greenhouse | Glasshouse |
| --- | --- | --- |
| Built from | 4 frames, 4 mechanical parts, 8 copper coils, 2 circuit boards | 8 frames, 24 glass, 4 gearboxes, 4 circuit boards |
| Reach | 24 m, about 1,800 m² | 36 m, about 4,100 m² |
| Restoration work | 160 points/s | 360 points/s |
| Time to fully restore the circle | 4 min 28 s | 4 min 35 s |
| Power and water | 360 W, 0.4 L/s | 720 W, 0.8 L/s |

- **Glass** is smelted from silica in either smelter, 2 s a batch: 4 silica + 2 coal → 2 in the Coal-fired Smelter, or 2 silica → 1 in the Electric Smelter. As for ceramic, coal is only fuel. One Glasshouse takes 48 silica.
- It is the first technology in tier 3, where each cycle pays one kit of all three kinds and carries 60 s of field work. Forty cycles is ten minutes of work for one laboratory. The proposal suggested 60 to 200 cycles; this starts lower, as the tier 2 technologies did.
- It has the same 4 × 3 m footprint and connections as the other two, so it can replace either on the same site. The older gardens stay.
- Like each tier before it, it costs twice as much to run and covers 2.25 times the land.

It works in existing saves that use the regional catalogue. All numbers are provisional.

## Power pylons

**Power pylons** (Electrical engineering and Laboratory research, 10 Basic kits) carries power across the map. It sits in tier 1 because water treatment and the first greenhouse already send the player to a distant lake.

- A pylon is 1 × 1 m, built from 4 plates and 1 mechanical part. It uses no power and has no switch.
- A cable between two pylons reaches 40 m, measured between the mastheads 6 m up. Any other cable, including one from a pylon to a machine, keeps the 12 m reach.
- Placing a pylon with a power connection in the bag joins it to the nearest pylon in reach and spends that connection. Build mode previews the cable first. Without a connection, or with no pylon in reach, the pylon still stands and can be wired by hand.
- Deconstructing a pylon returns it and one power connection for each cable.
- Terrain does not block a cable. In 4,000 random 36 m spans on Release Basin, one touched the ground.

The reach, height, recipe and price are provisional.

## Canisters

**Canisters** (Water treatment, 15 Basic kits) lets the player carry water to land that no pipe reaches. It needs nothing from another region. The numbers live in [`canisters.ts`](../../src/content/canisters.ts) and the [environment catalogue](../../src/content/environment.ts).

| | Canister | Canning station |
| --- | --- | --- |
| Built from | 12 plates, 4 mechanical parts | 6 plates, 2 mechanical parts, 2 electrical parts |
| Holds | 100 L of clean water | 200 L tank, 8 canisters waiting, 8 finished |
| Size | One bag or cargo slot each | 2 × 2 m |
| Power | None | 60 W |

- A canister is an ordinary item. The player moves it between the bag, a vehicle's cargo and a canning station by hand. A buggy's eight slots carry 800 L, which runs one greenhouse for 67 minutes or one heated greenhouse for 33.
- It costs as much material as a greenhouse because it is reused for ever (Simon, 25 December 2026). Emptying one gives the canister back.
- One station does both jobs. Beside a lake it stands on the clean side of water treatment and fills the empty canisters put in it. At an outpost it empties full ones into its tank, which feeds greenhouses through a pipe. Each canister takes 10 seconds.
- Its four pipe connections work both ways, like those of a water tank. It takes clean water only.
- It has no belt connections. Loading vehicles automatically is out of scope for now.
- An empty canister and a water canister are two different items, so another fluid later is one more item and one more pair of jobs.
- Water in a canister still belongs to the lake it came from. The lake does not refill that share until the water is used, just as for water in a pipe or tank.
- Deconstructing a station returns its canisters. One that was being emptied comes back full. One that was being filled comes back empty, and its water returns to the lake with the rest of the station's.
- A full canister cannot be taken apart for scrap. Empty it first.

All numbers are provisional.

## The Nursery and the Ecology kit

The Ecology kit is the second kit that needs another region. It is the first use for silica, which stays sealed until half the land around it is restored, so restoration opens the way to it.

**Ceramics** (Ore smelting and Advanced fabrication, 20 Basic and 20 Survey kits) lets both smelters fire silica. **Horticulture** (Greenhouse restoration and Ceramics, 30 Basic and 30 Survey kits) unlocks the rest, including the **Nursery**. This is the research upgrade Simon asked for before restoration also feeds research: greenhouses only restore land, and growing something for the factory comes later.

| Item | Recipe | Made in | Solid value |
| --- | --- | --- | --- |
| Ceramic | 4 silica + 2 coal → 2, or 2 silica → 1, 2 s | Coal-fired or Electric Smelter | 2 |
| Planter | 2 ceramic + 1 frame, 6 s | Medium Fabricator, by hand or MiniFab | 10 |
| Seedling tray | 1 planter + 10 L of clean water, 24 s | Nursery only | 10 |
| Ecology research kit | 1 seedling tray + 1 circuit board + 1 gearbox, 12 s | Advanced Fabricator only | 36 |

- The Nursery is a 3 × 3 m building made from 4 frames, 2 mechanical parts, 6 ceramic and 2 circuit boards. It draws 150 W.
- It has one job, so it needs no recipe. Planters arrive at the back, left or right, by belt or by hand, and trays leave at the front. Clean water uses the same three sides.
- Two Nurseries keep one Advanced Fabricator busy with kits. Between them they use 0.8 L/s, and one canister grows ten trays.
- The water for a tray is set aside when it starts and counts as used when the tray is finished. Taking the Nursery away early returns the planter to the bag and the water to its lake.
- Coal is only fuel for ceramics, as it is for copper. Firing them in the coal-fired Smelter is faster and pollutes.
- The [Glasshouse](#glasshouse) is the first technology to spend Ecology kits.

It works in existing saves that use the regional catalogue. All numbers are provisional.

## Depot storage

**Depot storage** (Sorting logistics, Ore smelting and Advanced fabrication, 10 Basic and 10 Survey kits) unlocks a store for outposts and for the main base.

| | Item storage | Depot storage |
| --- | --- | --- |
| Size | 2 × 2 m | 3 × 3 m |
| Stacks | 8 | 24 |
| Built from | 4 plates, 1 mechanical part | 4 frames, 2 mechanical parts |

- It works like item storage: belts in at the back, left and right, belts out at the front, no power, and a switch that pauses transfers.
- One output belt still carries 120 items a minute, so a depot holds more without moving more.
- The building itself needs no copper, so an outpost can make more of them from scrap once the research is done.

## Deep extraction

**Deep extraction** (Ore smelting and Advanced fabrication, 20 Basic and 20 Survey kits) unlocks the second extractor. Only one extractor can claim a deposit, so this is the only way to take more than 120 a minute from one.

| | Extractor | Deep extractor |
| --- | --- | --- |
| Scrap a minute | 60 | 120 |
| Ore or coal a minute | 120 | 240 |
| Power | 120 W | 300 W |
| Outputs | Front | Front and back |
| Built from | 2 plates, 1 mechanical part, 1 electrical part | 4 frames, 2 gearboxes, 2 circuit boards |

- It has the same 3 × 3 m footprint, so it can replace the first extractor on the same site without moving the belt.
- It needs both outputs. One belt connection carries 120 a minute, which the first extractor already fills with ore, so a single output would have hidden the extra speed. On scrap one belt is still enough.
- One on iron ore feeds two Coal-fired Smelters, and one on coal feeds two of them or sixteen generators.
- It costs two and a half times the power for twice the rate, so a second deposit is still the cheaper choice where there is one.
- Damaged land slows it in the same proportion as the first extractor.
- The [balancing tool](balance/README.md) sets how many times faster it is than the first extractor, so it follows any change to that one.

Release Basin deposits hold 500,000 coal, 50,000 scrap at the three outposts near iron, copper and silica, and 250,000 of everything else. At 240 a minute a 250,000 deposit lasts about 17 hours, an outpost about 3.5 hours and a coal deposit about 35 hours. The first extractor takes twice as long.

Both buildings work in existing saves that use the regional catalogue. All numbers are provisional.

## Planned research tree

The full proposal grows the tree from 20 to about 56 technologies across four tiers. The later slices build it in this order:

1. **Resources and gated deposits** (done).
2. **Coal and smelting** (done): the `regional-progression-1` content version, regional coal rules, the coal-fired and Electric Smelters, and restricted flow from damaged deposits.
3. **Tiered kits and tree.** Done so far: the Advanced Fabricator, its parts and the Survey kit, the higher tier 1 kit prices, and [ceramics, the Nursery and the Ecology kit](#the-nursery-and-the-ecology-kit). Still to come: more technologies that spend Ecology kits, the Expedition kit, and planned technologies shown in the Research tab with layout positions for the new tree.
4. **Reach tools on existing systems**, such as longer reach, larger packs and lab upgrades. Done so far: [power pylons](#power-pylons), [depot storage](#depot-storage), [deep extraction](#deep-extraction), [canisters](#canisters), the [heated greenhouse](#heated-greenhouse), which replaces the proposed 20 m greenhouse range upgrade, and the [Glasshouse](#glasshouse).
5. **Feature threads** for the larger systems: vehicles, rail freight with water tank wagons, drones, raised roads and a restoration hub. Unbuilt features stay on the roadmap until their own work begins.

The water ladder runs from pipes, to [carried canisters](#canisters) for early outposts, to rail tank wagons for dry regions at scale.

## Decisions on the open questions

Simon answered the proposal's open questions on 20 December 2026:

- **Names.** Iron ore, copper ore, lithium salt and coal stay. Wetland silt is now **Silica** (`silica`). Rare crystals are now **Tourmaline** (`tourmaline`), chosen the same day. The resource list will grow as the game matures.
- **Opened deposits stay open,** with their flow restricted on damaged land, as described above.
- **Canisters** are the low-volume link before rail. Canning stays fluid-agnostic: a canister holds whichever fluid it was filled with, so fluids other than water can be added later. On 25 December 2026 Simon decided that a canister is an item: the player carries it in the bag and can move it into a vehicle's cargo. Loading vehicles automatically is out of scope for now. [Canisters](#canisters) records what was built.
- **Dual-purpose restoration infrastructure** is wanted, but not from the start. Restoration machines first only restore; a researched upgrade later lets them also feed research, for example a Nursery that grows seedling trays for Ecology kits. [Horticulture](#the-nursery-and-the-ecology-kit) is that upgrade.
- **Saves.** Changing the regional tree in place and invalidating playtest saves is acceptable. Clearer feedback on whether a save works with the current version is separate work in its own thread.
- **Biochar** replaces coal in steel; copper needs no coal.

## Open questions

- Regions are provisional. [Exploration and regional goals](exploration-and-regional-goals.md) proposes how the game works them out from any map.
- The 8 m radius, the 50% and 30% thresholds and the 10% trickle need playtesting on Release Basin.
- How biochar is made: which restored-land material feeds it, and in which machine.
- Which technologies spend Ecology kits after the [Glasshouse](#glasshouse).

## Future design exploration

- **Gases.** Handling gases could become part of very advanced manufacture, and possibly of restoration (Simon, 20 December 2026). Hydrogen from an Electrolyser is one example raised earlier. This needs its own design work before it enters the tree.
