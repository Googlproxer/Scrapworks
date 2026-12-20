# Progression expansion

Updated 19 December 2026. This guide records the agreed direction for growing Scrapworks beyond the opening factory, what is built so far, and the planned research tree. The [resource catalogue](../../src/content/resources.ts) owns resource names and balance; the [world contract](../../src/contracts/world.ts) owns the list of resource IDs.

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

Fernwater Basin is a test map and is not a constraint. A larger test map will host the new regions.

## Regional resources

| Resource | ID | Solid value | Region | Opens |
| --- | --- | --- | --- | --- |
| Mixed scrap | `scrap` | 1 | Everywhere | From the start |
| Coal | `coal` | 0 | Coal basin | From the start |
| Iron ore | `iron-ore` | 2 | Rocky outskirts | From the start |
| Copper ore | `copper-ore` | 2 | Rocky outskirts | From the start |
| Wetland silt | `wetland-silt` | 1 | Dead wetland | At 50% land health |
| Lithium salt | `lithium-salt` | 2 | Dry salt flat | At 30% land health |
| Rare crystal | `rare-crystal` | 3 | Remote highlands | From the start |

Every resource is an ordinary item: it stacks in the bag and buffers, extractors and salvage produce it, and it counts towards extraction history. Solid values follow the material-conservation rule, so later recipes that consume these resources must preserve value. Values are provisional until the tiered recipes exist.

Map authors place deposits of any resource as `Deposit` markers ([world markers](../../tools/world/README.md)) or with the Terrain Lab layout editor ([standalone authoring](standalone-world-authoring.md)). No current map places the new resources yet.

## Restoration-gated deposits

A deposit of a gated resource starts sealed. It opens once the average land health within 8 m of its centre reaches the resource's threshold. The simulation checks sealed deposits at the environment cadence (every 20 ticks). Opening is recorded once in the deposit's save data (`opened: true`) and later pollution never reseals it, so a player cannot lose access to an outpost they have already restored.

While a deposit is sealed:

- Salvage is refused with "Restore the land around this deposit before salvaging it."
- An extractor can still be built on it, so players can prepare the site. It waits with the **Needs restoration** status, which appears in the problems list, and the inspector explains that nearby greenhouses or scrubbers will open the deposit.
- The renderer tints the deposit towards a dull grey; it returns to its resource colour when it opens. Deposit colours are placeholders until the resource art exists, and the new resources have no item sprites yet.

## Coal in the early and mid game

The opening factory stays renewable. After it, coal becomes the main power source and the carbon for steel. New games use the `regional-progression-1` content version, which carries these rules in `REGIONAL_ENERGY_RULES` ([environment catalogue](../../src/content/environment.ts)). Saves made before it keep `opening-progression-1` and the prototype rules, so their generators, pollution and research tree do not change under them.

| | Prototype rules (older saves) | Regional rules (new games) |
| --- | --- | --- |
| Coal power research | Optional side branch | Main line; Ore smelting needs it |
| One generator | 12 kW, about 100 basic machines | Unchanged: runs a medium factory, smelters included |
| Coal burned at full output | 1 every 42 s; one extractor feeds about 80 generators | 1 every 4 s; one extractor feeds about 8 |
| Water at full output | 2.4 L/s | Unchanged |
| Pollution at full output | 7.2 a second, within 6 m | 144 a second, within 20 m |
| Building a power plant | Possible with sorters and junctions, but coal use is too low to need it | A row runs off one belt and one pipe: a sorter beside each generator sends coal in (coal-filtered lane) and passes the rest on, and pipe junctions split the water |

The pollution radius is the Manhattan distance over which every polluting source spreads its emissions on landscape maps, so in new games it also widens the reach of any other emitter. Raw water still doubles a generator's emissions and Pollution mitigation still cuts them by 40%.

A large plant scales like a Satisfactory manifold and can reach very high output from a big enough coal field and water source, at the cost of making restoration nearby very difficult. Power keeps today's units (decided 19 December 2026): a big plant grows by adding generators, not by rescaling the numbers towards gigawatts. Coal deposits on larger maps should be large but finite.

**Ore smelting** needs Coal power and Extraction and costs 15 Basic kits. It unlocks the **Smelter**, a 3 × 3 m machine built from 6 plates, 2 mechanical parts and 2 electrical parts, with the Medium Fabricator's belt ports. It is electric, drawing 1.5 kW, and turns 2 iron ore and 1 coal into 2 steel plates every 2 seconds, about four times the plate rate of a recycler line. The coal is the carbon in the steel, not fuel. Smelting cannot run by hand, in the MiniFab or in a fabricator, and the Smelter runs nothing else.

Only the coal a recipe consumes pollutes: 288 for each coal, spread over the job (`steelPollutionPerCoal`). A steel Smelter at full speed therefore pollutes like a generator at full output, 144 a second, softened by Pollution mitigation. Recipes without coal, such as copper coil, leave the land clean, and an idle Smelter does not pollute.

Late in the tree, biochar replaces coal as the steel's carbon and removes that pollution (decided 20 December 2026). Biochar comes from restored land, so clean steel depends on restoration. The biochar recipe and the machine that makes it are not designed or built yet. All values are provisional.

## Advanced fabrication and the Survey kit

The regional catalogue adds the first tiered kit. **Advanced fabrication** (Medium fabrication and Laboratory research, 20 Basic kits) unlocks the **Advanced Fabricator**, a 4 × 3 m machine built from 8 plates, 4 mechanical parts and 4 electrical parts. It draws 150 W, takes belts on four sides like the recycler, and runs recipes with three or four distinct inputs, which also lets it assemble three-input equipment such as recyclers. Its parts chain needs copper from the outskirts:

| Item | Recipe | Made in | Solid value |
| --- | --- | --- | --- |
| Copper coil | 2 copper ore, 2 s | Smelter (Ore smelting) | 4 |
| Frame | 3 plates, 4 s | Basic Fabricator, by hand or MiniFab | 6 |
| Gearbox | 1 frame + 2 mechanical parts, 6 s | Medium Fabricator, by hand or MiniFab | 14 |
| Circuit board | 2 electrical parts + 1 copper coil, 6 s | Medium Fabricator, by hand or MiniFab | 12 |
| Survey research kit | 1 gearbox + 1 circuit board + 1 frame, 12 s | Advanced Fabricator only | 32 |

Copper coil needs no coal and does not pollute (decided 19 December 2026). No technology costs Survey kits yet: the tier 2 technologies that spend them arrive with the reach tools.

Tier 1 kit technologies now cost more Basic kits, each carrying 10 s of field work: Sorting logistics 10, Energy storage 15, Water treatment 20, Greenhouse restoration 30, Coal power 20, Pollution mitigation 25, Ore smelting 15 and Advanced fabrication 20. Older saves keep their prices.

## Planned research tree

The full proposal grows the tree from 20 to about 56 technologies across four tiers. The later slices build it in this order:

1. **Resources and gated deposits** (done).
2. **Coal and the Smelter** (done): the `regional-progression-1` content version, regional coal rules and Ore smelting.
3. **Tiered kits and tree.** Done so far: the Advanced Fabricator, its parts and the Survey kit, and the higher tier 1 kit prices. Still to come: the Nursery (grown seedling trays), ceramics, and the Ecology and Expedition kits, each needing materials from another region, and planned technologies shown in the Research tab with layout positions for the new tree.
4. **Reach tools on existing systems**, such as longer reach, larger packs, depot storage and lab upgrades.
5. **Feature threads** for the larger systems: vehicles, rail freight with water tank wagons, drones, raised roads and a restoration hub. Unbuilt features stay on the roadmap until their own work begins.

The water ladder runs from pipes, to carried water canisters for early outposts, to rail tank wagons for dry regions at scale.

## Open questions

- Resource names and regions are provisional.
- The 8 m radius and the 50% and 30% thresholds need playtesting on the larger map.
- Whether water canisters are a tool, an item or a vehicle load.
- Whether the Ecology kit should need the Nursery, which ties it to clean water.
- How biochar is made: which restored-land material feeds it, and in which machine. Copper uses no coal; ceramics are assumed not to either.
- Whether later tree changes ship under another content version, or saves from in-between playtest builds can be dropped.

## Future design exploration

- **Gases.** Handling gases could become part of very advanced manufacture, and possibly of restoration (Simon, 20 December 2026). Hydrogen from an Electrolyser is one example raised earlier. This needs its own design work before it enters the tree.
