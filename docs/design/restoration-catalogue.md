# Restoration catalogue

## Reclamation Basin · Phase 6

The [environment settings](../../src/content/environment.ts) and [landscape health system](../../src/simulation/landscape-health.ts) govern the live Basin. The earlier M8 tables below document the flat regression world. In particular, its unlimited expansion and per-cell health accounting apply only to that fixture.

Adjacent water buildings connect automatically wherever compatible ports face each other across a shared tile edge. Built-in couplers bridge foundation height differences up to 0.5 m. Straight pipe ends meet at the height of the facing port, and couplers bridge the step at corner pipes. The N marker on a junction identifies world north (+Z), and the amber arrow points out through its configured overflow port.

Every simulation second the worker spends actual industrial work on the nearest unsaturated land within 16 m of a greenhouse, 24 m of a [heated greenhouse](progression-expansion.md#heated-greenhouse) or 8 m of an air scrubber. These ranges use horizontal sample-centre distance. Coal distributes damage over land and water within 6 m by Manhattan distance. Signed work shares demand at saturation. Area-weighted health includes untouched land, partial samples and independent water slots. Only fully restored area counts toward the 100% area readout.

| Local condition | Result |
| --- | --- |
| Land below 60%, no donor | Waits for a healthy neighbour or direct work |
| Land below 60%, one or more donors | One habitat increment per 200 ticks, capped at 60% |
| Coal emissions during that window | Skip that increment even if industrial work offsets all damage |
| 60% to below 80% | Further gains need direct restoration |
| 80% to 100% | Supports each neighbour across a shared dry edge |
| Water | Keeps its own source quality and volume accounting |

A 4 m sample can receive growth from at most four directions. Diagonals and water gaps are excluded. Valleys gain 6 percentage points per minute, highlands 3, and shorelines 3–9. Each ten-second shoreline increment equals 0.5 plus the adjacent water quality percentage divided by 100. Shared edge length weights multiple sources. Use starting health and quality to determine eligibility and rates, then apply industrial work before filling any room left below 60%. Passive additions never consume power, water or machine work.

Removing equipment leaves its soil intact. Building on that soil hides plants without interrupting natural recovery. Field Kit → Factory → Local ecology reports the local habitat, health, condition and active rate, or the source and quality while wading. On dry banks over water-only samples, it shows the shoreline habitat and marks the land health reading as unavailable. The [architecture roadmap](world-architecture-and-environmental-restoration.md) covers version 5 continuation, appearance, benchmarks and reproduction steps.

## Original M8 reference

Designed 9 November 2026 under the full M8 authorization. All numbers are provisional playtest balance. The [agreed plan](../plans/milestone-08-restoration-and-energy-choices.md) owns product rules; `src/content/environment.ts` owns reviewed runtime values. Existing research, solid recovery, shared labs and item transport retain their rules.

### Content and bootstrap

Energy storage costs four Basic kits/50 field seconds after electrical engineering and labs. Water treatment costs six kits/60 seconds after labs and recycling. Greenhouse restoration costs eight kits/80 seconds after water and storage. Optional coal costs four kits/50 seconds after electrical engineering and labs. Mitigation costs six kits/60 seconds after coal and water. All costs also require the same produced-kit eligibility; lab/field sources retain the shared queue and local payment. Green completion requires 18 kits, independently of coal/mitigation. Every construction recipe uses obtainable plate/wire/mechanical/electrical parts; safe handcraft and personal MiniFab assembly remain available. Basic/Medium factory eligibility follows actual input arity. No Advanced factory or personal liquid/power upgrade is introduced.

| Equipment       | Plate | Wire | Mechanical | Electrical | Work / power                                   |       Water capacity |
| --------------- | ----: | ---: | ---------: | ---------: | ---------------------------------------------- | -------------------: |
| Water pump      |     4 |    0 |          2 |          1 | 60 W, 6 L/s                                    |                 12 L |
| Pipe            |     1 |    0 |          0 |          0 | power-free, 8 L/s connections                  |        6 L per piece |
| Pipe junction   |     2 |    0 |          1 |          0 | power-free, 8 L/s connections                  |                 12 L |
| Water treatment |     6 |    0 |          2 |          2 | 160 W, 4 L/s                                   | 24 L total raw/clean |
| Water tank      |     6 |    0 |          0 |          0 | power-free                                     |                200 L |
| Water return    |     2 |    0 |          1 |          0 | power-free, 4 L/s                              |                 12 L |
| Greenhouse      |     8 |    0 |          3 |          3 | 180 W, 0.2 L/s, 70 health points/s             |                 12 L |
| Grid battery    |     4 |    4 |          0 |          3 | 120 kJ, 1.2 kW each way, 95% charge efficiency |                  0 L |
| Coal generator  |    10 |    0 |          4 |          3 | 12 kW, 500 kJ per coal                         |                 24 L |
| Air scrubber    |     6 |    0 |          2 |          3 | 120 W, 24 health points/s                      |                  0 L |

The regional catalogue adds the [heated greenhouse](progression-expansion.md#heated-greenhouse), built from 4 frames, 4 mechanical parts, 8 copper coils and 2 circuit boards. It uses 360 W and 0.4 L/s, supplies 160 health points/s and holds 24 L. It also adds the [canning station](progression-expansion.md#canisters), built from 6 plates, 2 mechanical parts and 2 electrical parts, which uses 60 W and holds 200 L, and the [Nursery](progression-expansion.md#the-nursery-and-the-ecology-kit), which uses 150 W, holds 24 L and turns 10 L of clean water into each seedling tray.

Assemblies take 12 s, and a straight-pipe assembly takes 4 s and yields two pieces. Straight pipe pieces stack to 40. A 2 m run has the same 12 L buffer and assembly cost as before. Pipe and junction segments are walkable single cells. Other machinery uses the [spatial contract](machinery-spatial-contract.md). Rotated pump and return attachments sample water beyond the shoreline edge in the authored terrain. Existing extractors can claim the new coal deposit and output coal rather than scrap; manual salvage can extract either raw resource. Coal has no scrap-equivalent solid value and is not a recipe for minting scrap. Fuel consumption is irreversible; unburned buffered coal remains recoverable.

The local green acceptance layout adds one battery, two turbines, pump/treatment/junction/tank/return, three greenhouses, two spare pipes and fifteen cables to earned renewables. Its equipment costs 332 scrap-equivalent and its 18 kits cost 144, for 476 additional scrap before experimentation. The optional coal/scrubber branch, ten kits and four cables add 176. The diagnostic gathers 800 scrap, leaving 148 scrap-equivalent recovery/rebuild margin; each of the three authored scrap deposits supplies 250,000. The full industry/transport route and dedicated M8 Field Research route share this numerical budget. This is a conservative bootstrap budget, not a human pacing measurement.

Three greenhouses request 540 W and 0.6 L/s; the pump and fully dirty treatment bring the water/restoration chain to 760 W. Three turbines plus the earned solar panel and a 120 kJ battery cover ordinary variability; a 75-second event at the full 760 W load needs at most 57 kJ before counting event generation. Work slows safely if storage is insufficient. Three supplied greenhouses produce 210 health points/s against 40,000 total map points, a nominal 190.5 seconds before positive-return benefits, startup and shortages. Their nominal consumed water is 114 L, well within the eight-cell lake's 8,000 L capacity. A full 12 kW coal generator consumes 2.4 L/s, within the 4 L/s treatment and 6 L/s pumping limits.

### Local health

Health starts at zero on every cell and accumulates within 0–100%. Apply environment work once per 20 simulation ticks. Accumulate actual supplied greenhouse/scrubber work and actual coal emissions between updates and save those budgets. Use Manhattan distance rings, extending across the full map as nearer cells saturate; there is no fixed greenhouse-radius limit. At each ring, contributors equally share each cell's unmet health, bounded by their remaining budgets, and unused shares are redistributed. Negative coal influence is local within three cells, shared across that footprint; subtract net signed influence before clamping so positive influence can fully offset it. Do not duplicate capped contributions as frontier overflow. Removal alone does not lower health. Reaching 100% across all 400 cells latches the checkpoint and its simulation tick; subsequent pollution does not revoke completion.

### Water conservation and quality

Cardinally connected lake cells form a stable source identified by their lowest cell index. Each supplies 1,000 L initial capacity. Source withdrawal is uniform over all cells, and pumped quality is their mean health. Outside rain, each lake cell refills 0.01 L/s; during rain it refills 1 L/s. Refill has the receiving source's current quality and does not itself restore health. Outstanding water reserves source capacity: natural refill can replace consumed water, but cannot occupy the space needed to return pipes/tanks' extracted-but-unconsumed water. Thus `volume + outstanding <= capacity`, and source accounting always satisfies `outstanding = extracted - consumed - returned = attributed network litres`. Water in filled canisters counts as attributed litres too, kept in one pool for the whole world, and that pool always holds 100 L for each filled canister.

Water batches retain source, litres and quality. Each buffer keeps at most two pools per source: clean bypass water and untreated water with volume-weighted mean quality. Splitting and consumption proportionally divide source pools; merging never erases source attribution. Every positive volume is retained, including microscopic split fractions; only zero-volume records are removed. Fully clean quality is normalized to exactly 100 to avoid floating-point-only treatment costs. Treatment converts up to 4 L/s to quality 100, scaling cost/work with the untreated fraction. Already clean water passes through without treatment work or power cost, still obeying throughput and capacity. Greenhouses require quality-100 water; coal accepts any quality, with emissions multiplied from 1× for clean to 2× for untreated water. Coal uses 0.0002 L/J. Returning treated water to its source grants up to four cell-health points per returned litre, scaled by quality improvement over the source, and never duplicates volume or rewards moving unchanged water.

A normal shoreline outfall targets its adjacent lake. Cross-lake returns require unreserved receiving capacity, improve that receiving source's quality and record paired transfer-in/out totals; the originating source's outstanding attribution is settled exactly. Dismantling instead returns every remaining batch in the affected connected water network to its extraction source, including disabled branches. Committed partial coal fuel energy and battery charge dissipate on dismantling; intact buffered coal and embodied solids recover once, and already burned fuel/water never receive a refund.

Facing adjacent water ports connect automatically. An ordinary pipe has two bidirectional ends. Aim one end during placement and the other snaps to a facing outlet, forming a corner when needed. Use a junction to branch a pipe run. Treatment keeps separate raw inputs and a clean output. A contiguous pipe run equalizes its stored volume across segments without pressure. Junctions divide service among ordinary routes with reachable space. A nominated world cardinal overflow route opens after ordinary routes run out of available capacity. Connections are limited to 8 L/s, with phase-start batches moving through at most one external edge per tick. Pump demand disappears when no capacity remains. Dismantling returns unconsumed batches in the connected system to their attributed sources.

A water building's window shows the litres a second that cross its ports, averaged over the last second, apart from what it stores: full buffers often have water running straight through them. Each meter fills at the rate the building works at, or at 8 L/s for pipes, junctions, tanks, canning stations and Nurseries. Every pipe in a run shows what the whole run carries. Only watched buildings are measured, and the measurement is never saved. A treatment plant counts as running while clean water passes through it without power, and as blocked once it is full and nothing leaves.

Older 1 m saves use their existing links to orient each ordinary pipe. Pipes with links on three or four sides become junctions. Stored water and its source attribution carry over. Newly facing ports connect on load and can open additional routes.

### Weather and energy

Keep the four-minute daylight cycle and ordinary 250–500 W wind. Seeded weather schedules the next event 180–300 active seconds away, for 45–75 seconds, with rain selected about two thirds of the time. Announce events 30 seconds ahead. Rain multiplies solar by 0.4 and wind by 1.5; Dunkelflaute multiplies solar by 0.2 and wind by 0.05, overriding the normal floor. Save the schedule, durations, PRNG and current event; no wall-clock/offline advancement. Forecast only reveals weather within its announcement window, using known curves otherwise.

Coal ramps up over 12 s and down over 8 s, with a 10 s minimum stable hold. Forecast the next 60 s using known weather and current runnable demand. Stop only if forecast renewables can cover grid demand and required battery charging; restart when that forecast is insufficient. Coal is base load, can charge batteries and takes dispatch precedence during transitions; curtail renewables rather than bypassing the ramp. Batteries discharge into remaining deficits and retain proportional runnable consumer sharing. Charge from real surplus at at most 1.2 kW, crediting 95%; never charge and discharge a battery in the same step. Reconcile against actual productive work, including partial final operations and shared lab work. Coal fuel and water are spent only for actual generated joules, with partial fuel saved. Base emissions are 0.0006 local health points/J, doubled at quality zero; mitigation research multiplies emissions by 0.6 and unlocks the powered scrubber.

### Map, saves and verification

Author a 20 by 20 map at 2 m/cell, a connected 4 by 2 lake, one 250,000-coal deposit and additional 250,000-scrap deposits. Keep original authored assets and usable opening traversal. Compiler terrain markers, not a second runtime layout, own the lake. Bind saves to a canonical fingerprint of authored definition data, distinct from mutable health/depletion; reject a changed map before candidate worker/scene creation, report invalidity and offer deliberate deletion/New Game. Old saves need no upgrade. Preserve exact same-map weather, water attribution/quality, environment cadence/budgets, coal ramps/fuel, batteries, research and objective continuation.

CI checks are focused invariants/component/fixture tests. Full earned UI routes, accelerated-clock diagnostics and representative performance checks are local/manual only. Record measured results and limitations in the M8 report before claiming completion.
