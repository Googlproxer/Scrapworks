# Scrapworks balance

The TypeScript catalogues own current balance, and the balancing tool changes it. The authoring history from the discontinued Fibery workspace follows below.

## Balancing tool

Simon asked for it on 23 December 2026: balance what one machine makes against what the machines after it use, as Satisfactory does by stating items per minute, without keeping a spreadsheet in step with the game. Run `yarn dev` and open `/dev/balance` ([source](../../../src/app/features/balance-tool/)).

- **Machines** lists every machine and recipe with the items it uses and makes in a minute. Select one to see how many of each machine before and after it keep pace, and to change its batch size, time, rate or power.
- **Whole factory** works back from research or an item to the machines, belts and power it needs, and shows what is left over. A recycler stops when anything it makes has nowhere to go, so leftovers matter.
- **Research** shows costs and times, and what the way to the first laboratory asks of a player working by hand.
- **Changes** lists what would be saved, and can return to the starting numbers.

**Save to the project** writes [`balance-tuning.ts`](../../../src/content/balance-tuning.ts) through a small server that `yarn dev` runs on the same computer ([source](../../../tools/balance/server.ts)); the game then reloads with the new numbers. Commit that file to send them to the live build. Without `yarn dev`, **Copy changes** gives a list to paste elsewhere.

The catalogues keep the starting numbers, and the tuning file holds only what differs and wins. Machine numbers apply to every save. Recipe and research numbers apply to the new-game rules. Older saves [are fitted to the new numbers](../save-resilience.md#balance-changes) when they load. Tests of the game's rules load the starting numbers instead of the tuning, so a balance change cannot break them; [one test](../../../src/content/balance-tuning.test.ts) checks that the game accepts the tuning.

A recipe must make materials worth as much scrap as it uses, and the tool refuses to save one that does not. Buildings are worth whatever they cost, so their prices are free to change. The tool changes amounts and times; adding or swapping an ingredient is a change to the catalogue. Belt speed, water, coal burn and pollution are not in it.

The game shows players the same rates, above the input and output slots of each machine's inspector and in the tooltips of a fabricator's recipe choices. Both work them out in [`machine-rates.ts`](../../../src/content/machine-rates.ts), so they cannot disagree.

## First laboratory factory

Tuned on 24 December 2026, after Simon's playtest found the opening a little too quick and one extractor outran two recyclers. The aim is that each machine keeps pace with the next, so one of each runs a first laboratory:

| Machine | Uses each minute | Makes each minute | Share of its time |
| --- | --- | --- | --- |
| Extractor, on scrap | | 60 scrap | 100% |
| Recycler | 60 scrap | 18 plates, 12 wire, 12 scrap | 100% |
| Basic Fabricator, mechanical parts | 12 plates | 6 mechanical parts | 40% |
| Medium Fabricator, electrical parts | 6 plates, 12 wire | 6 electrical parts | 60% |
| Medium Fabricator, Basic research kits | 6 of each part | 6 kits | 80% |
| Laboratory | 6 kits | | 25% |

- A kit takes 3 plates and 2 wire, and recyclers now make them in that proportion. Before, they made far more wire than kits use, and a recycler stops for good once its wire has nowhere to go.
- Nothing is left over but scrap, which can go back into the recycler or into storage. There is no slack either: plates that all go to mechanical parts leave none for electrical parts, and the wire backs up again.
- Only scrap slowed down. Ore and coal extractors still make 120 a minute, which feeds one Coal-fired Smelter or eight coal generators.
- The later [deep extractor](../progression-expansion.md#deep-extraction) is set as a number of times faster than the first extractor, now 2, so it keeps that lead when the first one is tuned.

## Authoring history

Fibery was discontinued in December 2026; the Fibery references and links below preserve the earlier authoring record and may no longer work. Opening progression changes are maintained directly in the [runtime catalogue](../../../src/content/opening.ts) and [opening redesign](../scrapworks-opening-progression-redesign.md).

Configured 28 October 2026. The initial catalogue was hosted in the **Scrapworks** space in [Fibery](https://scrapworks.fibery.io/Scrapworks/38).

## Views

The [toolbar terminology revision](toolbar-revision-2026-11-08.json) renames the existing Equipment category to **Equipable**, preserving its option identity. `Equipable Kind` distinguishes **Tools** (the prybar, equipped to the player) from **Placeables** (seven factory machine kinds and power connections, assigned to saved toolbar slots). The [power-connector revision](power-connector-revision-2026-11-09.json) moves the existing power connection from Component into Equipable → Placeables for two-click world wiring. Catalogue entity counts and Source IDs are unchanged; earlier receipts retain their dated terminology.

| View | Purpose |
| --- | --- |
| [Crafting tree](https://scrapworks.fibery.io/Scrapworks/43) | Initial entity-card layout; annotations/layout intentionally not updated for the revised opening |
| [Research tree](https://scrapworks.fibery.io/Scrapworks/44) | Initial 21-card layout; native database prerequisites change with records, while layout/annotations remain untouched |
| [Items](https://scrapworks.fibery.io/Scrapworks/38) | Material values, stack policy and personal-system representation |
| [Recipes](https://scrapworks.fibery.io/Scrapworks/39) | Calculated input summary, outputs, work duration, executor and research unlock |
| [Recipe ingredients](https://scrapworks.fibery.io/Scrapworks/40) | Authoritative quantities for each recipe/item input pair |
| [Research](https://scrapworks.fibery.io/Scrapworks/41) | Prerequisites, calculated payment summary, duration, scope and decision basis |
| [Research costs](https://scrapworks.fibery.io/Scrapworks/42) | Thirty-one contributions with separate payment and cumulative eligibility quantities |

The current catalogue has **136 records in five databases and 33 prerequisite links**: twenty items, nineteen recipes, 45 ingredients, 21 technologies and thirty-one research costs. The [Milestone 5 catalogue](../research-catalogue.md) and [reconciliation receipt](milestone-05-revision-2026-11-08.json) add Basic research kits, paid first-factory research and a kit-funded logistics stage, reusing all existing technology identities. The [Milestone 6 receipt](milestone-06-revision-2026-11-08.json) adds eight equipment items, eight assembly recipes and 23 ingredients. The [Milestone 7 receipt](milestone-07-revision-2026-11-09.json) adds conveyor/sorter items, two assembly recipes and five ingredients under the existing logistics technology; [the transport catalogue](../transport-catalogue.md) defines provisional rates, capacities, ports and recovery. The existing Equipable → Placeables taxonomy and Source IDs are preserved. Fourteen technologies/seventeen recipes are executable; other catalogue entries remain deferred. Numerical balance remains Draft. Technology prerequisites use a many-to-many relation, with its inverse Dependent Technologies. All listed prerequisites are required. Improvised tools is the opening root and still requires scrap eligibility/payment and timed work. Material recovery follows it, mechanical/electrical assembly are siblings, and Mini fabrication requires both. All MiniFab upgrades also require the base Mini fabrication technology plus their related technology.

The [Fibery project tracker](../../plans/fibery-tracking.md) contains the project's milestones and tasks. Relevant tasks link to catalogue entities through Technologies, Recipes and Items; the inverse Delivery Tasks relation provides a route back to design and implementation work.

## Historical editing workflow

This section describes how the discontinued Fibery workspace was used. Fibery served connected catalogue and graph authoring. Open a whiteboard card to edit its underlying database entity. Change ingredient quantities in Recipe ingredients and research contributions in Research costs. Recipe Input Summary and Technology Payment Summary are formulas over these records, so their displayed text follows edits. Edit Technology.Prerequisites to change research dependencies.

The research board's dashed connectors are native database relationships. Fibery displays both sides of the self-relation, so use the Prerequisites field to determine direction; the layout progresses from left to right. The crafting board's dashed blue connectors are native output-item relationships. Its solid green material-input arrows are layout annotations derived from the initial Ingredient records: review those arrows when changing a recipe's ingredient set. They are not automatic relation synchronization.

Whiteboard group labels and explanatory text are annotations. They do not approve balance values or change database records. When manually revisiting a whiteboard, review its entity cards, annotations and layout; this is a freeform canvas rather than an automatically arranged tree. At the user's request, the 28 October opening revision updates only database entities/relations and leaves both whiteboards alone. Their old annotations may disagree with the revised tree; entity fields and the repository catalogue are authoritative.

## Design status

The [progression specification](../player-progression.md) records agreed direction. The [opening catalogue](../opening-catalogue.md) records the agreed component-led opening and safe handcrafting rules; quantities, stacks and durations remain provisional playtest values. The Recipe Executor option **Handcraft or MiniFab** records both capabilities; these recipes have MiniFab Required unchecked. Handcrafting is UI-bound and refunds only unfinished work; MiniFab background jobs remain independent. Items, recipes and technologies start in the Draft review workflow; Balance Basis and Decision Basis separately identify draft numbers, agreed capabilities and proposed dependencies.

Unscoped future technology costs/durations remain null with Payment Summary **Undecided — not free**. Milestone 5 supplies twenty explicit provisional cost rows and work durations for its nine continuation technologies; their workflow and numeric balance remain Draft. Research starts incomplete. MiniFab is a personal subsystem, not an inventory item, and has no inventory stack. Mixed scrap and the simple opening components start at 100 per stack, configured per item; complex items can use smaller caps. Inventory begins at 24 bag slots plus an equipped-tool slot, with no weight. The agreed salvage/crafting capacity rules are in the progression specification. Research payments are separate from crafting costs and do not reduce cumulative eligibility history.

## Repository and verification

[fibery-import.json](fibery-import.json) records stable source IDs, Fibery entity UUIDs/URLs, view URLs and the initial import validation. It contains no authentication material and is an import receipt, not a live export or synchronization job. The [opening catalogue](../opening-catalogue.md) and [progression decisions](../player-progression.md) preserve the repository design; retired tool trials are covered by the [cleanup recovery record](../../plans/3d-cleanup.md).

The original import was checked against all source records: nine items, eight recipes, twelve ingredient records, 21 technologies, ten research costs and all 24 prerequisite pairs. Linked quantities, output/unlock relations and unknown future costs were verified. All eight recipes conserve scrap value; source IDs are unique. The whiteboards use real entity cards inserted through Fibery's interface.

Historically, Fibery edits did not update Markdown design or game runtime; accepted revisions were reconciled into the repository by reviewed export/diff. Make new balance changes directly in the TypeScript catalogue. Stable Source IDs remain in use. This authoring setup does not implement or authorize gameplay milestone work.

The [M8 implementation](../../plans/milestone-08-restoration-and-energy-choices.md) and [numerical catalogue](../restoration-catalogue.md) supply paid storage, water, greenhouse, optional coal and mitigation. The [revision receipt](milestone-08-revision-2026-11-09.json) records 191 live catalogue records and 42 prerequisite links: 32 items, 29 recipes, 69 ingredients, 25 technologies and 36 research costs. Runtime values, ingredient quantities, related identities and prerequisite links were read back and verified. Existing coal and prior identities, historical receipts and whiteboards are preserved. Values remain Draft playtest balance; Advanced fabrication and personal MiniFab upgrades remain deferred.

The [28 October opening revision receipt](opening-revision-2026-10-28.json) records the current 64-record IDs/URLs, 32 prerequisites, replaced scrap-only rows, shared executor option and accepted rules. The initial import receipt remains historical. The revised database was read back and checked for source-ID uniqueness, acyclic prerequisites, reachable paid handcrafting, material conservation and unspecified future costs. All five opening behavior design tasks are Done, including winding/charge; Milestone 3 gameplay implementation remains Open.

The [inventory/capacity revision](inventory-capacity-revision-2026-10-28.json) records the later agreement on 24 bag slots, equipped-tool slot, no weight, configurable simple stacks of 100, 2 m reach, ground salvage overflow and player-priority crafting capacity. Scrap now has a concrete 100-item stack cap. Recipe notes and pending gameplay/save task criteria reflect the rules; record counts and research topology are unchanged. Initial salvage controls/rates and tool direction are now agreed; handcraft inventory exclusivity guarantees refund space. Durability is potential later work only. Inventory/salvage/tools design is complete with a configurable 250,000 total starter scrap; exact placement and tuning remain Milestone 3 authoring. Field Research was the next design task at that checkpoint; all five opening design tasks are now complete.

The [salvage/handcraft clarification](salvage-handcraft-revision-2026-10-28.json) records accepted 3 s / 1 s salvage settings, first-tool behavior, ground pickup and exclusive player-inventory ownership during active handcrafting. Cancellation refunds commit before ownership is released, so there is no handcraft refund-to-ground case. Durability is a potential later mechanic, outside current scope. This superseded the earlier refund-overflow question at that checkpoint. Later Field Research and MiniFab revisions below settle their explicit exceptions and buffer policies.

The [Field Research revision](field-research-revision-2026-10-28.json) records background work, gradual direct inventory consumption, automatic material waiting, enabled-only bag contributions alongside labs and permanent progress/material investment on pause or switch. Research cannot be cancelled or refunded. Enabled research may consume uncommitted bag stock during handcrafting without taking current inputs or protected result/refund capacity. Synchronized cycles consume one of every still-required item together; if any is missing, the entire cycle waits, without partial payment or unpaid catch-up. Completed item-cost totals stop consuming. The behavior design task is Done; implementation remains pending. Catalogue quantities, durations, topology and Draft workflows are unchanged; serial pacing totals are reference arithmetic with overlap now possible.


The [MiniFab buffer/recovery revision](minifab-buffer-recovery-revision-2026-10-28.json) supersedes manual feeding and bag-only output assumptions: the initial device pulls one operation at a time for a player-requested job, with one-operation input/output buffers and direct precursor use. Cancellation keeps ingredients, discards partial work and retains blocked items in buffers; residual input types constrain replacement recipes and uncleared output constrains starting. Initial recipes match handcrafting; hazards/liquids need later upgrades. Scrap-origin solids recover as scrap, other solids as source ore, liquids are lost; completed re-crafts add history while recovery/transfers do not. Advanced field-use niches and exact ore/liquid accounting remain future content. Catalogue counts/topology and provisional balance remain unchanged; no gameplay is implemented.


The [winding/charge revision](winding-charge-revision-2026-10-28.json) records five turn-equivalents to fill, 60 seconds of active crafting at 2x, no idle/paused/blocked drain, and fractional/reversed handle travel across pointer, selected stick and directional keys. Gearing reaches a one-turn full recharge independent of capacity. Unlimited battery levels add 50% capacity with doubling costs; exact base upgrade materials remain provisional, and capacity increases grant no charge refill. All opening design tasks are complete; no gameplay was implemented and whiteboards remain untouched.


The [Milestone 3 readiness review](milestone-03-readiness-2026-10-28.json) confirms no remaining opening gameplay-design blocker, settles MiniFab-before-research stock contention and atomic full-capacity disassembly, and separates later catalogue candidates from the five technologies/six recipes required now. Runtime catalogue/state expansion and first playable authoring remain implementation work; accumulated design changes are uncommitted.


The [ECS sequencing revision](../../plans/ecs-foundation-revision-2026-10-28.json) adds the first Milestone 3 implementation gate: select/prove an actual ECS runtime before new inventory/salvage/research/crafting code. Milestone 4 persists its plain capture/rebuild data; Milestone 6 extends it with factory systems. This changes engineering sequencing, not catalogue records or the five completed opening gameplay-design decisions. No dependency/runtime implementation is installed by the plan revision.
