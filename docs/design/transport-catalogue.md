# Transport catalogue

Milestone 7 design, 9 November 2026. Numerical values are provisional playtest balance. See [player progression](player-progression.md#logistics-and-later-transport) for the separate sorter, overflow rules and power-free transport. See [the delivery plan](../plans/milestone-07-transport.md) for implementation evidence.

| Placeable | Safe assembly inputs                             | Work | Bag stack | Embodied scrap | Factory assembly                        |
| --------- | ------------------------------------------------ | ---- | --------- | -------------- | --------------------------------------- |
| Conveyor  | 1 plate + 1 mechanical part                      | 4 s  | 40        | 3 per piece    | Medium Fabricator (two distinct inputs) |
| Sorter    | 2 plates + 1 mechanical part + 1 electrical part | 12 s | 5         | 12             | Handcraft/MiniFab; Advanced is deferred |

Each conveyor assembly produces two 1 m pieces. Sorter assemblies produce one device. New runs unlock conveyors through Basic logistics for one plate, one mechanical part and 10 seconds of field work. Sorting logistics unlocks the sorter for four Basic research kits and 60 seconds of field work after its prerequisites. Legacy current-grid runs use Sorting and conveyors to unlock both. A straight 2 m conveyor run still costs one plate and one mechanical part, and deconstructing it returns its two empty segments as conveyors.

The [local factory route](../../tests/acceptance/transport-route.ts) exercises the extractor feed, distinct sorter lanes and the return run around the moving block on the shipped map. A shorter [fixture](../../src/simulation/transport.test.ts) checks that a machine fits into a recessed cell while all routes remain usable.

## Geometry and automatic connections

Each conveyor and sorter occupies one 1 m construction cell and rotates in quarter turns. Conveyors are walkable. A sorter’s 0.92 × 0.92 × 1.5 m collider fits within its reservation. Toolbar placement consumes one owned item. Set a conveyor’s straight, left or right path in its inspector. The new exit takes effect automatically, and any held items stay on the belt.

During belt placement, the rotation control sets the exit. Each press turns it a quarter turn, through the same four directions everywhere. The belt’s shape then follows from the outputs facing its tile, whether they belong to belts, sorters or machines. A feed from one side only makes a corner. A feed behind the exit, or feeds from both sides, keep the belt straight, and the side feeds join it. Only the new belt is shaped by this rule. Pipes use the same exit control, but take the right-turn approach when both sides have a facing outlet.

Ports use stable local IDs and rotate with the machine. Front faces +Z at rotation zero. The recycler has two separately addressed back inputs. Machine outputs automatically feed facing inputs across a shared tile edge at matching heights. A conveyor on the tile faced by a machine output accepts that feed from any side. Belts join through opposing exits and back intakes. A belt feeds a machine only when the belt’s configured exit points into that machine’s input. Side-by-side belts can carry items past machine inputs. Direct machine transfer works before conveyor and sorter research.

A perpendicular belt can feed the side of any straight belt. Through traffic takes the first slot, and a pending through item reserves the last free slot while its transfer is waiting. Side feeds share the slots that remain.

Turquoise arrows point in and mark material inputs. Amber arrows point out and mark material outputs. The arrows appear on placed machines and placement previews, and the material inspector lists the same port names. Blue arrows apply to water, with double-headed arrows for ports that can send or receive it.

| Entity                    | Inputs                                                                           | Outputs                                                |
| ------------------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Conveyor                  | Back from belts, side merges on straight runs, any side from machines or sorters | Front, left or right, according to its configured path |
| Sorter                    | Back                                                                             | Item or Any filters on left, right and front           |
| Recycler                  | Back, back-2, left, right                                                        | Front                                                  |
| Basic / Medium Fabricator | Back, left, right                                                                | Front                                                  |
| Extractor                 | None                                                                             | Front                                                  |
| Nursery                   | Back, left, right                                                                | Front                                                  |
| Deep extractor            | None                                                                             | Front and back                                         |
| Item / depot storage      | Back, left, right                                                                | Front                                                  |
| Laboratory                | All four sides, into its local buffer                                            | None                                                   |
| Solar / wind              | None                                                                             | None                                                   |

Side inputs let two fabrication ingredients and extractor/returned-scrap supply merge through distinct real ports. Direct links use the same arbitration and rate rules as belts. Machine recipe/item compatibility is checked again during movement. A changed recipe can make an existing route wait; delivered stock is retained for manual recovery.

Item storage unlocks with Basic logistics in the Basin. Assemble one bin from four metal plates and one mechanical part. The 2 × 2 m bin holds eight stacks in one inventory. Load and collect items from the bag, feed the left, right or back ports, or take items from the front. The bin needs no power. Pause automatic transfers to hold stock while keeping manual access available. [Depot storage](progression-expansion.md#depot-storage) works the same way and holds 24 stacks.

A machine with two outputs, such as the [deep extractor](progression-expansion.md#deep-extraction), fills both from the same buffer. Each output keeps its own rate.

## Bounded movement and sorting

Each conveyor holds two units. The sorter holds four units per output lane (twelve total). Machine buffers retain their existing stack capacities. Each unit stores its item, lane and integer travel progress. Straight travel takes five 20 Hz ticks (0.25 s at 4 m/s). Turns use the distance between the configured edges. Progress caps at the end of the path while blocked. Each connection transfers at most one unit every ten ticks, or two units/s in steady state. New connections start with the full ten-tick interval, so disconnect/reconnect cannot bypass that rate. Cooldowns cap at ten ticks; no blocked/paused backlog creates a burst. Transport needs no electricity and has no offline progress.

Each sorter exit can filter for an item, accept Any item, or stay closed. Specific item filters must be unique. The sorter tries the matching item exit first. It splits unmatched and overflow items among Any exits by cycling through left, right and front. The cycle advances on each assignment to an Any lane and skips exits without a compatible connection or room in their lane. When every eligible lane is full or unavailable, the leading item waits at the input. Each lane releases its assigned items in order. A disconnected output retains its contents. Filter edits must still accept every held item in its assigned lane. Dismantling requires bag space for all held items and the sorter itself.

All decisions use phase-start containers. Reserve both source stock and destination capacity, then commit together; new arrivals are never offered again in the same tick. A unit moves at most one edge per tick. Destination capacity is conservative: outgoing stock does not create a vacancy for incoming stock in the same phase. A completely packed ring can wait until the player removes stock; no simultaneous vacancy solver is added.

Stable edge-ID round-robin service per destination prevents persistent extractor/returned-scrap competition from starving one source when capacity repeatedly appears. Per-edge item rotation lets mixed-output sources offer other available materials when one sorter lane is blocked. The saved last-served edge/item and cooldowns determine the next result independently of container iteration order. Source reservations prevent offering the same logical unit twice.

Run transport once before factory work in the existing worker callback. Commands, handcraft, salvage and MiniFab retain their current priority. Transported lab inputs may fund that tick's existing shared research coordinator. Current-tick factory output becomes available in the next transport phase. Transport never touches pending job output, committed ingredients, research ledgers or deposits and never changes extraction/production history.

## Ownership ledger

Transport-only fixtures freeze production/research and compare exact per-item totals across source outputs, machine inputs and every transit lane. The solid-value ledger additionally counts bag/ground stock, equipped tools, the owned MiniFab body and its input/output stock, unfinished handcraft inputs, remaining deposits, placed machine/transport bodies, power-connection bodies, machine buffers and permanently paid research contributions. A MiniFab job references its already-counted committed input; a request or future output adds no stock.

For each factory job count unfinished committed inputs **or** its completed pending result, never both. Extractor prospective output remains part of the finite deposit until commitment and is excluded from job stock. Production/extraction histories, recipe/filter IDs, transport edges/cursors, toolbar assignments and renderer meshes are references or statistics, not additional ownership. Material edges have no body value; power connections retain their existing embodied scrap. Recovery returns the building item and its wires as power connections and retains intact contents; it does not credit history. The focused ledger fixture includes a running MiniFab, ground stock, finite deposit, research sinks and a completed pending factory result while transport runs and a machine is dismantled.

## Persistence and presentation

Gameplay snapshot version 4 and content namespace `modular-grid-1` save the stable port IDs, transit progress, service state and arbitration cursors. The worker validates ownership, geometry and capacities before candidate activation. See [save resilience](save-resilience.md#format-and-compatibility) for pre-grid backup access.

Babylon renders procedural transport bodies, directional arrows, material links and bounded unit projections. Angular displays the resulting links and owns belt paths, sorter filters and textual blocked/disconnected feedback. The worker rebuilds topology when a building or belt path changes. Existing saves keep transit, cooldowns and fairness cursors on retained links. New links start with the normal transfer interval. A side-loaded unit also saves its entry side for presentation.

Earlier two-filter sorter saves retain their configured left and right filters. Stock already assigned to the old front lane can drain through its saved exit. Set a front filter to accept new stock on that lane.

The sorter saves its last Any lane so the rotation resumes after loading. Sorters with no saved rotation start at the first eligible Any exit in left, right and front order.
