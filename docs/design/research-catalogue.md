# Milestone 5 research catalogue

The table applies to new runs. Current-grid saves retain their original catalogue and research-gating rules. The [TypeScript catalogue](../../src/content/opening.ts) owns balance and stable IDs. See the [factory catalogue](factory-catalogue.md) for separate equipment construction costs.

## Paid continuation

Research needs only its prerequisites and its payment. There is no lifetime production or extraction requirement (removed 20 December 2026: it always matched the payment, so it was redundant). Current inventory supplies the paced bundles. All prerequisites in a row are required.

| Technology | Prerequisites | Payment | Fully supplied field work |
| --- | --- | --- | --- |
| Electrical engineering | Mechanical assembly, Electrical assembly | 1 mechanical part + 1 electrical part | 12 s |
| Solar power | Electrical engineering | 2 plates + 2 wire + 1 electrical part | 15 s |
| Wind power | Electrical engineering | 2 plates + 1 mechanical part + 1 electrical part | 15 s |
| Mixed recycling | Mechanical assembly, Electrical assembly | 2 plates + 1 mechanical part + 1 electrical part | 18 s |
| Basic fabrication | Mechanical assembly | 2 plates + 1 mechanical part | 12 s |
| Medium fabrication | Basic fabrication, Electrical assembly | 2 mechanical parts + 2 electrical parts | 35 s |
| Extraction | Mechanical assembly | 2 plates + 1 mechanical part | 12 s |
| Laboratory research | Medium fabrication, Electrical assembly | 2 mechanical parts + 3 electrical parts | 45 s |
| Basic logistics | Mechanical assembly | 1 plate + 1 mechanical part | 10 s |
| Sorting logistics | Basic logistics, Mixed recycling, Mechanical assembly, Laboratory research | 4 Basic research kits | 60 s |

Laboratory research also unlocks the Basic research kit recipe. Its recipe is **1 mechanical part + 1 electrical part → 1 kit in 8 seconds**. It is safe to handcraft or request from the power-free MiniFab, including automatic eligible precursors. Stack limit is 50 and solid value is 8 scrap, exactly its embodied inputs. Future Medium fabrication supports its two distinct ingredient types. Basic accepts exactly one input type; Medium exactly two; future Advanced three/four only. General fabrication cannot bypass mixed recycling by executing the personal plate/wire recovery recipes.

Basic logistics unlocks conveyors early. Sorting logistics retains its runtime and source IDs and unlocks the sorter. Legacy current-grid saves use Sorting and conveyors to unlock both.

## Restoration continuation

M8 adds Energy storage, Water treatment, Greenhouse restoration, optional Coal power and Pollution mitigation with 4/6/8/4/6 Basic-kit costs and 50/60/80/50/60 field seconds. The [restoration catalogue](restoration-catalogue.md) records prerequisites, construction inputs and operating values. Coal retains its existing authoring identity; storage/water/greenhouse/mitigation have deliberate new identities. Research unlocks blueprints and never grants free machines.

New games from 19 December 2026 use the regional catalogue (`regional-progression-1`). There Coal power is on the main line: Ore smelting needs it and Extraction, and unlocks the coal-fired Smelter. Advanced fabrication unlocks the Advanced Fabricator and the Survey kit, and Electric smelting, paid in Basic and Survey kits, unlocks the cleaner Electric Smelter. Heated greenhouses costs the same and unlocks the 24 m greenhouse, as does Deep extraction, which unlocks an extractor twice as fast. Depot storage costs half as much and unlocks a 24-stack store. Canisters follows Water treatment for 15 Basic kits and unlocks the canister and its canning station. Ceramics fires silica for 20 Basic and 20 Survey kits, and Horticulture, for 30 of each, unlocks the Nursery and the Ecology kit. Glasshouses, the first to cost Ecology kits, takes 40 of each kind and unlocks the 36 m greenhouse and its glass. The tier 1 kit technologies cost 10 to 30 Basic kits. Older saves keep the tree and prices they were made with. The [progression expansion](progression-expansion.md) guide records the regional rules.

## Construction blueprints

These are separate, provisional construction costs displayed with the unlock. Research grants a blueprint, never a free object. Milestone 6 implements crafting, placement and operation using these costs.

| Blueprint | Construction inputs |
| --- | --- |
| Power connection | 1 plate + 2 wire |
| Solar panel | 2 plates + 2 wire + 1 electrical part |
| Wind turbine | 2 plates + 1 mechanical part + 1 electrical part |
| Mixed-output recycler | 3 plates + 1 mechanical part + 1 electrical part |
| Basic Fabricator | 2 plates + 1 mechanical part |
| Medium Fabricator | 4 plates + 2 mechanical parts + 2 electrical parts |
| Extractor | 2 plates + 1 mechanical part + 1 electrical part |
| Laboratory | 4 plates + 2 wire + 2 mechanical parts + 3 electrical parts |

The first Medium Fabricator, lab and their research/kit unlocks require only existing components. No machine needs its own output, research kit or coal to unlock/build itself. All eight equipment assemblies remain available by hand and through the MiniFab. The catalogue validator audits technology/recipe cycles, unique IDs, positive priced work/costs, material conservation and resource/unlock reachability, including these construction inputs.

The [Milestone 6 implementation](../plans/milestone-06-first-working-machines.md) supplies all eight researched equipment types, Basic/Medium fabrication, scrap-only extraction and manually supplied labs. The [factory catalogue](factory-catalogue.md) and [Fibery receipt](balance/milestone-06-revision-2026-11-08.json) record work, stacks, footprints, buffers and power values. The recycler supplies bounded random plates/wire with solid-value scrap remainder; wired networks share power proportionally. Blueprint inputs, shared queue/payment semantics and safe handcrafting remain the same.

## Shared queue and source coordination

New games start with Field Research enabled and an empty queue; loading preserves the saved enable/pause choice. The player owns one ordered queue and every field/lab source follows its head. Add/remove/move commands validate IDs, completed/duplicate entries and bounds before mutation. Plan a technology after its outstanding prerequisites appear in valid earlier queue positions. Validate the entire order on adds and moves. Removal previews dependent entries and requires confirmation of the exact group. The worker still requires completed prerequisites before the head advances. Stock and cumulative extraction/production history do not prevent queuing; a head that lacks those inputs/history waits in order. Empty queues are idle.

All technology ledgers survive removal/reordering, including the current task. Re-adding resumes consumed-material investment, completed work and partial cycle time. Completion grants the unlock once, removes the head and stops research for that simulation step; remaining source time is discarded rather than spilling into another technology. Field enable/pause controls only bag contributions. The UI provides native keyboard-operable move/remove buttons, stable focus and text states alongside progress indicators.

The plain [research rules](../../src/simulation/domain/research.ts) accept locally supplied workers. Physical labs use **four input slots and up to 4× field work rate** each, scaled by allocated power. Supplied labs are ordered by stable ID, then Field Research; application manual/current-handcraft commitments and requested MiniFab intake still happen before the field draw. Milestone 6 provides power and local buffer transfers; unpowered/disabled sources are omitted from the rule input.

Each source must have the complete next one-of-each still-required bundle in its own inventory before contributing work. Missing inputs do not advance work or accrue debt; stock from multiple sources is never pooled. At the cycle boundary that source atomically pays the bundle and increments contributions once. Paid-in-full materials leave subsequent bundles. No upfront reservation exists in this slice: shared partial cycle work belongs to the technology, not a worker, and a subsequent supplied source may continue it while paying the next full bundle. Source/queue changes therefore cannot strand reserved materials or reassign paid investment. Extra supplied labs add useful work to the same ledger, bounded by the next material payment and final completion.

The Research panel presents the implemented catalogue as a connected technology tree with a fixed details pane and editable queue. Green means researched, yellow means all prerequisites are researched, and red means prerequisite technologies remain locked. Material stock and production history never affect these colours. Active/queued badges are separate. Players can zoom with the view buttons or wheel, fit/reset the view, and drag the graph to pan; clicking a node selects its full-size details. Keyboard/controller focus reveals offscreen nodes. Planned branches remain descriptive and outside the executable tree.

## Persistence and stable identities

This section records the Milestone 5–8 format. New games now use `regional-progression-1`; [save resilience](save-resilience.md#format-and-compatibility) owns the current versions. Queue order and every ledger, including unqueued technologies, are saved in plain owned state. After full gameplay validation, loading filters older queue entries whose prerequisites are not yet researched, retaining the order of eligible entries and every ledger. The successful load names removed entries and marks the adjusted world unsaved; source revisions remain immutable until a subsequent save. Validation-only preflight produces no player notice. Durable schemas and worker command shapes do not change for this adjustment. The old independent `fieldTechnology` selector is replaced by `researchQueue`; there is no second target authority. M8 requires the exact current authored map and rejects changed-map saves before candidate preparation. No old-map migration is required.

The worker supports the explicitly known Milestone 4 `opening-1` revision. It validates the old item/recipe/technology namespace, converts an unfinished active field target into the sole initial queue head, defaults an absent target to an empty queue and runs the current full gameplay/native validators. It retains existing IDs, run identity, stock, committed handcraft inputs, MiniFab buffers/charge, partial research and native physics. Conversion operates on detached data and does not rewrite the committed slot until Save. Unknown versions, malformed namespaces/queues and incompatible physics remain rejected with existing rollback protection. No time advances or inputs repay during conversion. General migrations remain Milestone 9 and save-format optimization remains deferred.

The nine continuation technologies reuse their recorded Fibery `future.*` Source IDs. New kit identities are `item.basic_research_kit` / `recipe.basic_research_kit`, mapped to runtime `research-kit` / `basic-research-kit`. Costs use stable technology/item source pairs. [The revision receipt](balance/milestone-05-revision-2026-11-08.json) records database identities and reconciliation evidence; whiteboard annotations/layout are unchanged.

## Later branches

Advanced fabrication is implemented in the [regional catalogue](progression-expansion.md#advanced-fabrication-and-the-survey-kit) for new games; saves on older catalogues still list it as planned. Later MiniFab upgrades remain a non-executable roadmap contract until their own content slice supplies costs/recipes. M8 implements paid energy storage, water treatment, greenhouse restoration and optional coal/mitigation; the green dependency route requires no coal. MiniFab upgrades retain separate research, physical crafting/application and eventual autonomous min/max input/output controls.

See the [implementation report](../reports/milestone-05/2026-11-08/README.md) for verification and its limits.
