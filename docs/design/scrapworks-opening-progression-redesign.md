# Scrapworks: Opening progression and onboarding redesign

**Status:** Implemented provisional balance and opening guidance. Human pacing comparison remains open.

**Date:** 5 December 2026  
**Platform:** Browser-based Scrapworks (TypeScript, Angular UI, Babylon rendering, worker-owned simulation).  
**Scope:** New-game opening through the first working extractor-to-recycler production line.  
**Audience:** Implementing agent and playtesters.

## Runtime reconciliation

Fresh games use `opening-progression-1`. Earlier current-grid saves use `modular-grid-1`, with their original paid research, committed work, equipment values and recipe gates. The [TypeScript catalogue](../../src/content/opening.ts) owns balance. Adjust its values directly and playtest fresh runs on separate browser origins when comparing builds.

The live map already uses the 1 m construction grid. Facing material ports automatically connect at matching heights. Power cables still require explicit endpoints. A conveyor assembly yields two pieces. The verified starter layout uses generator `(9, 8)` at rotation `0` and extractor `(7, 11)`, conveyor `(6, 8)` and recycler `(7, 7)` at rotation `2`. These are zero-based occupied anchors. The extractor claims `scrap-deposit-1`. Moving the recycler anchor to `(7, 8)` instead provides a direct connection with no belt. Each generator option fits and both cables are within reach.

| Paper budget through milestone | Original wind / solar | Revised wind / solar |
|---|---:|---:|
| Prybar and MiniFab | 60 / 60 | 45 / 45 |
| Powered extraction | 176 / 166 | 101 / 97 |
| First working line with a direct connection | 244 / 234 | 131 / 127 |
| First working line with a conveyor batch | 334 / 324 | 143 / 139 |

Budgets are scrap equivalents for one renewable, one extractor, one recycler and the applicable research and connections, with no equipment surplus other than the second belt. The original belt route includes the kit-funded sorting prerequisites. The revised guide recommends the belt route and accepts direct connections. During play it checks actual extractor delivery and recycler output in the worker. On resume, it uses existing machines and production evidence to offer relevant guidance.

### Local verification on 6 December 2026

- The clean virtual-time routes on separate origins reached their first MiniFab output using paid actions. From prybar equip to the first automatic plate, the original script advanced 4,391 simulation ticks (219.55 s) and the revised wind-opening script advanced 2,567 ticks (128.35 s). The scripts include different gathering requirements, test actions and menu use. These are functional-run observations. Human elapsed play, menu time and shortage frequency still need playtests.
- The revised wind continuation started from an earned save. It placed and wired the extractor, collected scrap, unlocked Basic logistics, placed the belt, and produced recycler output from transported scrap before Laboratory research. The worker observed delivery at tick 23,027 and committed the first recycler output at tick 23,177. The same run subsequently paid for and completed Sorting logistics.
- The revised solar continuation started from a paid solar checkpoint and displayed the nighttime shortage at tick 20,590. It collected extracted scrap after daylight returned at tick 23,016, delivered scrap to the recycler at tick 25,162, and committed recycler output at tick 28,287. The line used one conveyor and two power connections before Laboratory research.
- The legacy research browser fixture retained its `modular-grid-1` identity and partial payment across a saved planned queue, reload and resumed research. The desktop and mobile research views passed AXE.
- The advanced legacy browser fixture preserved the original MiniFab assembly duration, restored the committed unit through IndexedDB and completed it once. The import, save, recovery and accessibility checks passed. The final production build, bounded built-worker smoke, 269 game tests and 351 focused Chromium tests passed locally.

## 1. Objective and rationale

The current opening establishes manual gathering, research and handcrafting, then introduces the Mini Fabricator (MiniFab), renewable electricity and stationary machinery. The first eight scrap needed to research and craft a prybar feel reasonable. The rest of the opening feels disproportionately slow: the player spends much of it in research and crafting menus, occasionally returning to the world to gather more scrap. In a recent informal playthrough, unlocking extraction felt like roughly fifteen minutes. This was not a timed benchmark.

The goal is to make the opening a guided introduction to factory building, not a lengthy prerequisite to it. Teach a capability once, then let the player use it to accomplish something tangible. Preserve the empty-handed start, meaningful tool improvement, earned research, component-based construction, personal-to-industrial automation progression and peaceful restoration identity.

The desired experience is: **gather → research → craft → build → automate → expand**. Bring the last three activities forward without trivialising later progression.

### Success measures

- A new player knows what to do next without needing to read a manual or repeatedly reopen a large panel.
- The first prybar is understood as an improvement to gathering, not merely a checked-off task.
- The MiniFab arrives before repetitive handcrafting becomes tedious; its background work and automatic precursors are obvious.
- The player builds a renewable generator and operational extractor early, then connects a basic production line before needing a laboratory.
- The player spends more time making decisions and interacting with the world than performing mandatory menu administration.
- Experienced players can ignore or hide guidance and progress normally.

Directional first-time targets: prybar around the first minute; MiniFab around 2–4 minutes; powered extraction around 4–6 minutes; first extractor-to-recycler line around 8–10 minutes. These are hypotheses for playtesting, not timers, hard requirements or measured baselines. An experienced player may progress faster; exploration and experimentation may take longer.

## 2. Scope and design guardrails

Implement together: early catalogue rebalancing, contextual objectives, research/crafting shortcuts and status, queue planning, and early basic logistics. Use the existing machines, recipes, controls, placement system, simulation and UI conventions. Do not rewrite the entire tech tree or invent a new tutorial scenario.

Keep the five opening technologies, including separate mechanical and electrical branches, for the first pass. Do not merge branches unless a later playtest supports that decision. Keep the four-ingredient MiniFab construction recipe and all basic material conversion ratios. Maintain paid research and separate paid construction. Keep field research available in the background, the MiniFab power-free, and manual crafting possible for researched safe recipes.

Out of scope: environmental component salvage (separate future design note), 1 m grid/multi-cell footprints, terrain height/editing, trains, bridges/tunnels, new machinery art or five-stage machine upgrade implementation, new resource types, storage placeables, auto-placement, free starter machines, or major restoration/late-game rebalance. Do not implement proposed features as prerequisites for this work.

## 3. Revised player journey

The sequence below is the recommended tutorial route, not a set of extra technology prerequisites. A player can research branches or build equipment in another valid order. Guidance should adapt rather than constrain.

| Phase | Player action | Lesson / tangible result | Directional elapsed target |
|---|---|---|---|
| 1. First salvage | Move to a nearby scrap deposit; gather enough for research and tool | Movement, reach, hold/toggle salvage | First minute |
| 2. Prybar | Research Improvised tools; craft/equip; salvage again | Research payments vs recipe unlocks; handcrafting; tool improves gathering | ~1 min |
| 3. Recover and assemble | Research Material recovery; produce plates/wire; unlock and craft both component types | Raw materials, ingredients, intermediate parts; sibling research paths | ~2–3 min |
| 4. Personal automation | Research and assemble MiniFab; request a useful part or construction item; return to world | Background crafting, automatic eligible precursors; optional winding | ~2–4 min |
| 5. Power | Research Electrical engineering and either renewable branch; craft, equip and place generator; prepare connection | Build toolbar, rotation, renewable generation, cable endpoints | ~4–5 min |
| 6. Extraction | Research Extraction; craft/place extractor on a valid deposit; connect and collect actual output | Power demand, powered extraction, machine inspection and buffers | ~4–6 min |
| 7. First production line | Research Basic logistics and Mixed recycling; place recycler and belt(s); connect facing ports and supply power | Material movement, routing, processing and finite buffers | ~8–10 min |
| 8. Workshop expansion | Collect recycler outputs; optionally research Basic fabrication; continue into Medium fabrication, labs, sorting and restoration | Production chains, expanded automation and self-directed goals | Beyond first line |

Do not require the player to build both renewable types, fabricate arbitrary surplus items, wind the MiniFab, build a lab, or research sorting to complete opening onboarding.

## 4. First-pass balance catalogue

These are specific, provisional values to implement and expose through the existing balance-authoring/testing workflow. Confirm actual branch/runtime defaults before changing them. If the current branch differs from the inspected repository catalogue, report the difference and reconcile it rather than silently applying obsolete assumptions. Values below use S = scrap, P = metal plate, W = recovered wire, M = mechanical part, E = electrical part, K = Basic research kit.

### 4.1 Opening research

| Technology (runtime ID) | Prerequisites | Existing payment / field work | Proposed payment / field work |
|---|---|---|---|
| Improvised tools (`improvised-tools`) | None | 4 S / 6 s | **4 S / 6 s** (unchanged) |
| Material recovery (`material-recovery`) | Improvised tools | 8 S / 12 s | 4 S / 5 s |
| Mechanical assembly (`mechanical-assembly`) | Material recovery | 4 P / 15 s | 2 P / 6 s |
| Electrical assembly (`electrical-assembly`) | Material recovery | 4 P + 6 W / 20 s | 2 P + 3 W / 8 s |
| Mini fabrication (`mini-fabrication`) | Mechanical + Electrical assembly | 1 M + 1 E / 12 s | 1 M + 1 E / 5 s |

Eligibility follows the corresponding paid quantities as before (lifetime extracted scrap or produced components, distinct from stock). Keep positive integer quantities, synchronized research bundles and positive work duration. Do not round a required ingredient to zero. MiniFab research retains both component types even though their minimum cost cannot be halved.

### 4.2 Personal crafting

| Recipe | Ingredients / output | Existing work | Proposed handcraft work | Proposed MiniFab work |
|---|---|---:|---:|---:|
| Scrap prybar | 4 S → 1 prybar | 4 s | 4 s | 4 s |
| Metal plate | 2 S → 1 P | 2 s | 1 s | 1 s |
| Recovered wire | 1 S → 1 W | 1 s | 0.5 s | 0.5 s |
| Mechanical part | 2 P → 1 M | 4 s | 2 s | 2 s |
| Electrical part | 1 P + 2 W → 1 E | 6 s | 3 s | 3 s |
| Base MiniFab | 2 P + 2 W + 1 M + 1 E → owned MiniFab | 12 s | 6 s | Not applicable |

Keep material ratios, stack sizes, reach, mining settings, tool auto-equip, MiniFab charge and buffer capacity unchanged initially. The live rates are one scrap per three seconds by hand and one per second with the prybar. Personal craft timing may need executor-specific configuration: `OpeningRecipe.seconds` is currently shared; preserve existing industrial fabricator timings for affected recipes rather than unintentionally doubling factory throughput. Keep optional MiniFab winding as an additional speed boost. Handcrafting still requires the visible panel and never auto-crafts missing precursors; the MiniFab remains distinct through unattended work and automatic precursor planning.

### 4.3 Early factory research

| Technology | Prerequisites (proposed) | Existing cost / work | Proposed cost / work |
|---|---|---|---|
| Electrical engineering | Mechanical + Electrical assembly | 2 M + 2 E / 30 s | 1 M + 1 E / 12 s |
| Solar power | Electrical engineering | 6 P + 4 W + 2 E / 40 s | 2 P + 2 W + 1 E / 15 s |
| Wind power | Electrical engineering | 6 P + 3 M + 1 E / 40 s | 2 P + 1 M + 1 E / 15 s |
| Extraction | Mechanical assembly | 4 P + 3 M / 35 s | 2 P + 1 M / 12 s |
| Mixed recycling | Mechanical + Electrical assembly | 6 P + 3 M + 2 E / 45 s | 2 P + 1 M + 1 E / 18 s |
| Basic fabrication | Mechanical assembly | 4 P + 2 M / 25 s | 2 P + 1 M / 12 s |
| Basic logistics (new `basic-logistics`) | Mechanical assembly | New | 1 P + 1 M / 10 s |
| Sorting logistics (existing `sorting-logistics`) | Basic logistics + Mixed recycling + Mechanical assembly + Laboratory research | 4 K / 60 s | 4 K / 60 s |

Preserve existing sibling branches and dependencies outside the explicit split. MiniFab ownership is a tutorial recommendation, not a new prerequisite on extraction/power. Electrical engineering still unlocks power connections, and solar/wind remain separate choices. Medium fabrication, Laboratory research, the Basic research kit and later restoration technologies retain their current payments, durations and dependencies. Sorting and later logistics remain the incentive to expand into labs. The proposed display name for the existing `sorting-logistics` node is **Sorting logistics**; retain its stable ID.

### 4.4 Starter equipment

Reduce entry costs for stationary starter machinery while retaining recognisable ingredient combinations and the need to manufacture each device. Do not implement a new upgrade tier system to do this: use the current base equipment as the entry-level machinery.

| Blueprint | Existing inputs | Proposed inputs | Proposed personal assembly work |
|---|---|---|---:|
| Power connection | 1 P + 2 W | Unchanged | 3 s (unchanged) |
| Solar panel | 4 P + 2 W + 2 E | 2 P + 2 W + 1 E | 6 s |
| Wind turbine | 4 P + 3 M + 1 E | 2 P + 1 M + 1 E | 6 s |
| Extractor | 4 P + 3 M + 1 E | 2 P + 1 M + 1 E | 6 s |
| Mixed-output recycler | 6 P + 3 M + 2 E | 3 P + 1 M + 1 E | 6 s |
| Basic Fabricator | 4 P + 2 M | 2 P + 1 M | 6 s |
| Conveyor | 1 P + 1 M | Unchanged | 4 s (unchanged) |
| Sorter | 2 P + 1 M + 1 E | Unchanged | 12 s (unchanged) |

Medium Fabricator, laboratory, utility and restoration equipment unchanged. Do not change generation, demand, extraction/recycling throughput, buffers, industrial assembly timings or conveyor speeds in this first pass. Review derived embodied material values, dismantling refunds and save compatibility in section 9. Preserve exact-input-count factory eligibility: each listed changed assembly retains its ingredient types. Later machine upgrade balance may change the economics again, but is not required here.

### 4.5 Paper budget sanity check

Using inspected definitions, not measured player time:

- Prior full MiniFab path: 60 S equivalent (including all research and prybar/MiniFab construction).
- Proposed full MiniFab path: 45 S equivalent: 27 S research + 18 S equipment. Research work 30 s vs 65 s. Assuming no surplus, no boosts and exact recipes, handcraft work is 36.5 s vs 80 s. At documented 3 s / 1 s gathering rates, mining is 61 s vs 76 s; serial sum is 127.5 s vs 221 s. Field research can overlap other work; movement, UI, stock contention and learning are excluded.
- Proposed MiniFab → wind-powered extraction: 56 S additional (engineering 8, wind research 12, extraction research 8, wind assembly 12, extractor assembly 12, one cable 4); 101 S total. Solar alternative: 97 S total, with its weather/daylight caveats.
- Proposed wind route through one-belt recycler line: add 42 S (recycling research 12, recycler 14, basic logistics research 6, one belt 6, one additional cable 4), for 143 S total. Layout may require more belts/cables or generation capacity; include those in actual route tests. No operating stock is required to start extraction on a valid non-depleted deposit.

These totals assume exact consumption and no incidental surplus; they are not minimum elapsed time or a promise that every map/weather seed meets the target. Validate them against a runtime catalogue calculation, not hardcoded UI labels. If a shorter route is possible, document it rather than restricting players.

## 5. Contextual onboarding

### 5.1 Presentation

Extend the existing dismissible/reopenable objective guide (`src/app/features/game/field-kit/opening-guide.ts` on the inspected branch) into a compact, contextual guide. Keep one main objective with a current actionable instruction, a progress count where useful, and a concise reason why the action matters. Show optional next action and allow opening the appropriate UI directly. Avoid a modal tutorial, forced pauses, locked navigation, fixed-duration text, scripted resource grants or forced camera control. Use the established Scrapworks UI palette and readable contrast; no new branding/assets required.

When an objective needs a menu, highlight the relevant tab, technology or recipe, scroll/focus it into view only on explicit navigation, and keep the guide accessible. Display actual bound input labels; respect keyboard/controller input, rebinding, focus ownership, reduced motion, responsive layouts and accessibility announcements. Do not steal pointer input from world controls. Highlights must not rely on colour alone. A hide/reopen control should work at all times, including after completion; optional preference may be local UI storage only.

### 5.2 Objective rules

Derive guidance from authoritative state and valid gameplay evidence; do not use an independent tutorial progress ledger as an authority. Extend existing read-only world projections when needed, without moving simulation ownership to the UI. The guide is a selector, not a quest engine that grants progress. Each row below specifies what to teach and when to move on.

| Step | Action / UI guidance | Evidence and handling |
|---|---|---|
| Move / locate scrap | Highlight nearest suitable non-depleted deposit or give a directional/range hint; teach move/orbit as needed | Existing moved state or extraction history; do not require exact movement path |
| Gather for prybar | Show combined remaining research + tool need, initially 8 S; explain reach and hold/toggle | Stock + committed/paid research contributions; do not confuse lifetime extracted total with spendable stock. Early research before 8 S is valid. |
| Research tools | Open Research, highlight Improvised tools, show 4 S payment and progress; explain background research | Technology unlocked; if already queued, show working/waiting instead of duplicate action |
| Craft/equip tool | Open Crafting on prybar; explain separate blueprint and crafting cost | Owned/equipped prybar; first crafted prybar auto-equips. If owned but unequipped, show equip action. |
| Use tool | Prompt return to world and mine again; show faster salvage | Observe actual post-equip salvage via existing events or run-local observation. If unavailable after load or player has already advanced, do not force repetition; use current equip/history evidence and non-blocking guidance. |
| Recover materials | Show Material recovery, then plate/wire recipes | Unlocked and lifetime produced both; if one is missing, show only that recipe. |
| Assemble components | Recommend mechanical first, electrical second; show missing payment and crafts | Both technologies unlocked and both part types produced; either order valid; stock spent on research still counts as learned production. |
| Build MiniFab | Show research payment and separate assembly requirements; compute combined need before player commits | MiniFab owned. If unlocked but unbuilt, focus assembly. If dismantled later, do not restart entire tutorial. |
| First automated craft | Request useful component/equipment via MiniFab; point out auto-precursors, background progress, optional charge | Actual completed MiniFab output observed where available. If evidence missing on an advanced save, infer from advanced state or present as a non-blocking tip. Do not require winding. |
| Build generation | Recommend one renewable branch; guide research, craft, equip/toolbar, place | A valid solar or wind generator exists; if placed earlier, skip. Explain weather/daylight and generation inspection. |
| Build extraction | Guide research, craft, valid deposit placement, power cable craft and connection; explain actual output buffer | Extractor has generated scrap or equivalent valid production evidence. A placed/unpowered extractor is not sufficient. If weather/input/output blockage occurs, show actionable diagnosis. |
| Build line | Recommend Basic logistics + Mixed recycling, craft equipment, place facing ports, align facing material edges, power recycler | A connected extractor→recycler path and evidence of delivered/processed scrap on that line; manually feeding a disconnected recycler does not prove logistics. Direct adjacent connections are valid; demonstrate a belt on the recommended route but do not force unnecessary construction. |
| First output | Inspect/collect mixed outputs; explain that outputs accumulate and later need sorting | Actual processed output on the connected line; allow existing advanced production to satisfy guidance. Do not require every random output type. |
| Continue | Offer Basic fabrication, labs, sorting and later restoration guide | Transition to normal existing objectives; no rewards or gameplay unlocks tied to tutorial completion. |

### 5.3 Branching and recovery

- Order guidance by unsatisfied useful action, not arbitrary technology order. Research already completed, stocked items, placed equipment, and valid advanced saves skip earlier tasks.
- If a selected goal is waiting on materials, provide a short gather/craft instruction, not a dead-end progress bar. If research is paused, explain how to resume. If a recipe has missing prerequisites, direct to that prerequisite.
- For factory steps distinguish researched, crafted/owned, placed, connected, powered, working, blocked and depleted. Use existing machine status and real port geometry. If a renewable source is producing too little, suggest another generator, an alternative renewable source or waiting while doing other useful work; do not falsely promise uninterrupted solar power.
- The extractor/recycler line may initially be manually unloaded. Mixed-output buffers can fill; prompt collection and introduce later sorter research as the solution. Keep mixed recycling random and sorting strict. Do not add deterministic industrial recovery or early filter belts to simplify the tutorial.
- If the player dismantles machinery, later goals can explain recovery/reconstruction without replaying foundational lessons. A save with advanced researched/placed equipment should enter relevant guidance rather than be demoted for missing early items. Where historical evidence is unavailable, prefer non-blocking tips and current valid evidence over invented persistent flags.

## 6. Reduce menu overhead

### 6.1 Persistent, compact world HUD

Provide a small collapsible status area showing the active objective, current research and current MiniFab request. Show only relevant sections; do not reserve substantial screen space for empty systems. Example:

```text
FIRST WORKSHOP
Build an extractor — 1 mechanical part still needed
[View plan]

Research: Extraction                 65%
Waiting for 1 mechanical part

MiniFab: Mechanical parts             2/3
Making metal plates (precursor)
```

Show actual state, not optimistic UI timers: researching, waiting for material/eligibility, paused, queued, crafting precursor, output blocked, completed. Include the next missing material and quantity when available. Clicking an entry opens the correct existing panel with the corresponding technology, recipe or job selected. Announce significant state transitions, not every tick. Collapse independently of the main guide; no per-tick deep world scans or excess worker publication.

### 6.2 Research and crafting cross-navigation

- Research details show paid/required, available uncommitted stock, missing contribution, lifetime eligibility, and required prerequisite status. Explain that contributed stock is consumed and that construction is separate. Distinguish in-progress committed craft ingredients from free stock.
- For each missing craftable material, provide a `Craft missing materials` action or recipe shortcut. Before MiniFab ownership, open the relevant unlocked handcraft recipe with a proposed batch count; offer subsequent ingredients in dependency order, but do not auto-start, auto-craft or silently close the crafting UI. If raw scrap is missing, display a gather instruction. After MiniFab ownership, preselect a request that can create eligible precursors; require ordinary confirmation to start/replace work. Respect current MiniFab request/cancellation and retained buffer rules.
- Provide a reciprocal research shortcut when a selected recipe is locked. Never bypass paid research. Preserve selections on navigation and use the existing exit confirmation if unfinished handcrafting would be interrupted.
- Keep explicit ownership transfer and existing toolbar placement flows. For the first placeable, guide the player to the Equipable assignment and actual build action; don't create a parallel building path.

### 6.3 Material planner

Provide a read-only bill-of-materials view for the selected objective, research technology or craft. Show remaining direct inputs, stock available, missing intermediates, and additional raw scrap needed. For multi-step goals, include outstanding research payments and construction inputs as separate rows with a combined total. Label quantities clearly; do not treat production history or prior contributions as available materials. Use actual selected catalogue values and recipe dependency graph, not duplicate tables in the UI.

Planning algorithm: combine the selected goal's remaining costs, subtract only available uncommitted inventory once, expand deficits through unlocked or planned deterministic personal recipes in dependency order, and aggregate raw deficits. Count existing intermediate stock before expanding its recipe. Account for remaining output/committed input from active work only as separately labelled expected supply; do not make future goods appear spendable now. Round batch counts up, prevent recursive cycles, distinguish missing technology from missing raw material, and do not assume arbitrary mixed-recycler outcomes. Never reserve or withdraw stock during preview. Refresh on relevant inventory/research/job changes. Show stock conflicts when a separate request or research may consume the same goods; planning is an estimate, not a reservation.

Support a single goal (research or craft) and a combined starter goal (e.g. powered extraction) for this milestone. Do not build an unrestricted factory planner or multiple simultaneous MiniFab requests.

## 7. Research queue planning

Current implementation accepts only technologies whose prerequisites are already researched. Extend it so a locked technology can be queued if every outstanding prerequisite appears earlier in the same queue (transitively, through valid earlier entries). Keep the existing shared Field Research/lab queue and one active head.

Rules:

1. Append only if all prerequisites are unlocked or valid earlier queue entries. No automatic spending, recursive enqueue or free unlocks. Offer a clear missing-prerequisite explanation when invalid.
2. Validate the entire resulting order atomically on add, reorder and removal. Reject a move that puts a dependent before an unsatisfied prerequisite. For removal, offer an explicit confirmation to remove the selected entry and all invalidated dependents together; otherwise leave the queue unchanged. Preserve every affected technology ledger, even if dequeued.
3. A queued locked technology is planned, not researchable yet. The worker may only advance the head when all actual prerequisites are unlocked and existing eligibility/material/source rules pass. No worker bypass or extra sources; head completion advances using existing timing semantics.
4. Queued entries can wait for ingredients/history. A shortage does not skip the head, consume later entries' resources, or accrue catch-up work. Field pause still affects field contributions only. Labs continue using their local buffers and the same queue.
5. UI clearly distinguishes available now, planned behind prerequisites, blocked by missing prerequisite, queued waiting for materials, active, and complete. Reuse existing graph and queue UI; do not use colour alone. Queue validation must be worker-authoritative, including save/load preflight. A saved valid planned queue must not be filtered merely because its later entries are not yet unlocked.

This is a convenience feature, not mandatory for finishing the tutorial. If a current branch already supports equivalent planning, reuse it and test it instead of duplicating it.

## 8. Basic logistics and first working line

Split conveyor availability from sorting. Add `basic-logistics`, linked from `mechanical-assembly`, and assign the existing conveyor blueprint/assembly to it. Keep the existing `sorting-logistics` stable identity, change its display name and add Basic logistics as a prerequisite; it unlocks the existing sorter only. Preserve its existing laboratory, mixed-recycling and mechanical prerequisites and kit payment. Update research graph labels, descriptions, field manual, objective selectors, recipes, item/technology authoring mappings and validation. Do not make sorting or a lab necessary for basic transport.

The initial line must be possible using ordinary starter-area deposits, current grid geometry, existing power connections, facing ports and current transport implementation. A recommended layout (schematic, not an exact map or scale):

```text
 Renewable generator
       |    |
       |    +------------------- power
       +--------- power          |
                 |               |
             Extractor -> Belt -> Recycler
             [deposit]            [output buffer]
```

Guide placement and rotation so material ports face each other. Teach automatic material connections and explicit two-endpoint power cables. The current transport system needs no electricity; do not teach that belts require power. Adjacent machines may also be connected directly where valid. Do not add free links or change transport rules. Ensure the first successful transfer and actual recycler output, not merely equipment placement, establish functional completion.

The inspected runtime uses an extractor and recycler at 120 W each, a wind floor of 250 W before weather, and solar varying with daylight. Recommend wind as a straightforward option when conditions permit, but show actual availability and demand. If a single source cannot sustain both, provide a useful power warning and actionable expansion suggestion. Verify a representative reachable layout on the real map; avoid forcing a map migration. Add a small authored spawn/deposit guidance adjustment only if proven necessary and approved as a separate compatibility-impacting change.

## 9. Simulation, content and save integrity

### 9.1 Existing authority and invariants

- Keep the browser architecture and existing authoritative worker/fixed-step simulation. UI projections, guide and planners must not create items, alter ledger progress, tick simulations or invent unlocked state.
- Preserve atomic stock transactions, integer inputs/outputs, inventory capacity, uncommitted-stock priority, handcraft per-unit refunds, MiniFab buffer retention and precursor rules, and synchronized research bundles. Research remains non-refundable after contribution; changing queue order retains progress.
- Preserve manual/current handcraft commitments before MiniFab intake before Field Research. Preserve factory transport-before-production ordering and shared lab/field contribution coordination. Do not change extraction/production history on transfers, refunds or cancelled units.
- All existing material-value conservation checks must still hold. The base MiniFab remains 14 S embodied value. Equipment values derive from their current input recipes; lower assembly costs must lower new equipment's derived value accordingly. Do not create a cheap-craft/high-refund loop.

### 9.2 Compatibility policy (required before release)

Changes to paid research quantities/durations, technology IDs/dependencies and equipment embodied values are content compatibility changes. Do not reinterpret partially paid old ledgers using new thresholds, invalidate committed jobs, or silently change the value of an already-owned old machine. Do not delete or overwrite old saves on load failure.

Preferred first-pass policy: introduce a versioned opening-balance catalogue for new runs and keep existing valid runs on their original content profile. Reuse existing schema/version dispatch where possible. Old-profile runs retain their existing costs, equipment values, recipe gating and work duration semantics; improved guidance and UI shortcuts may apply wherever compatible. A legacy guide must not promise early conveyors if they are still gated by sorting/labs under that profile. New runs, including a deliberately started new test run, use the revised profile. Keep old save recovery/export intact. Persist profile identity explicitly and validate content against that profile during load, import, runtime initialization and serialization. Never mix profiles within a run. If an existing configurable balance-profile mechanism covers this, use it instead of parallel ad hoc definitions.

If the project prefers migrating old runs into the revised catalogue, treat that as a separate explicit compatibility decision before implementation: define mapping for new Basic logistics, grandfather previously unlocked recipes, paid quantities/partial work, active requests, committed inputs, item stacks, placed buildings, embodied-value refunds and queued prerequisites. Test conservation and prevent double payment/reward. A migration cannot silently clamp or erase paid state. If version-aware loading is prohibitively invasive on the actual branch, report the blocker with alternatives; do not ship an unreviewed destructive migration or label valid older saves corrupt.

Guide state should remain derived. No durable tutorial flags are needed for this feature; UI preferences may remain local. Historical objective completion should use existing durable gameplay evidence where available and fall back gracefully to advanced state when historical event detail is absent.

## 10. Balance authoring and implementation map

Review the latest working branch first. The inspected repository paths are implementation anchors, not a guarantee that a later local checkout has identical files or symbols.

| Area | Likely source / documentation |
|---|---|
| Early recipes, timings, tech, IDs, validation | `src/content/opening.ts` |
| Factory continuation, blueprints, research kit, eligibility | `src/content/first-factory.ts` |
| Derived equipment values, assemblies, machine configuration | `src/content/factory.ts` |
| Personal crafting, research execution and world publication | `src/simulation/opening.ts`, `src/simulation/minifab-work.ts`, `src/simulation/domain/research.ts`, `src/simulation/ecs-runtime.ts` |
| World contracts, save versioning and validators | Existing `src/contracts/` and save/runtime codec paths; locate exact current owners |
| Objective guide and field manual | `src/app/features/game/field-kit/opening-guide.ts` and its host |
| Research, crafting, MiniFab and gameplay HUD | Existing Angular game/field-kit components and services; locate actual selectors and commands |
| Catalogue documentation | `docs/design/opening-catalogue.md`, `research-catalogue.md`, `factory-catalogue.md`, `transport-catalogue.md`, `player-progression.md`, `GDD.md` |
| Authoring identities and reconciliation | `docs/design/balance/README.md` and current authoring export/reconciliation workflow |

Balance changes are authored directly in the TypeScript catalogue and documented in the repo. Compare the revised build with the pre-change build in separate clean browser profiles or origins. `basic-logistics` uses the stable source ID `tech.basic_logistics`. The original Fibery records remain historical references.

## 11. Delivery sequence

1. **Baseline and audit.** Inspect current content, guide, save/version handling, tests and current branch differences. Record existing costs, timings, route and guide behaviour. Confirm that the revised route is geometrically and electrically feasible on the current map. Determine profile compatibility strategy before mutating content.
2. **Content and compatibility.** Implement versioned balance definitions, executor-specific personal timings where needed, lower equipment costs, new Basic logistics and sorter gating. Update derived values and catalogue validators. Add tests for both profiles and reachability. Keep the existing UI functional throughout.
3. **Guide and HUD.** Replace broad early objective stages with detailed view-derived actions and diagnostics. Add world status, targeted navigation/highlights, accessibility and responsive behaviour. Reuse existing field manual and update its relevant explanations.
4. **Planning and queue.** Add material cost/deficit preview, research/crafting cross-navigation and validated prerequisite-aware queue planning. Keep manual and MiniFab command semantics unchanged. Test state transitions and error recovery.
5. **Integration and playtest.** Run paid new-game routes, existing-save regression, accessibility/input tests, profile comparisons and documented manual playtests. Update the runtime catalogue reference, progression docs and verification record. Keep code changes narrowly scoped and avoid unrelated refactoring.

These phases can be reviewed independently; release the revised opening only once its full progression, guidance and compatibility are coherent. Do not implement environmental salvage or the grid/terrain roadmap in this work.

## 12. Acceptance and test plan

### 12.1 Deterministic automated tests

- Catalogue validates unique IDs, positive integer costs, positive work times, reachable prerequisites and safe recipe outputs. All late technologies remain reachable from an empty start. Verify exact table values for both profiles and computed recipe budgets.
- Eight scrap still suffices to research and craft the prybar using ordinary paid actions. Starting inventory/tech remains empty; tool auto-equips and improves actual salvage.
- Both component branches can be researched in either order. MiniFab requires both and is hand-assembled for its existing four ingredients. No early factory shortcut bypasses paid research or recipe prerequisites.
- Handcraft personal durations and MiniFab durations use the intended profile; industrial durations are unaffected. Verify partial cancellation refunds, capacity protection, automated precursor completion, output blocking and charge behaviour.
- Research cost reductions do not alter history semantics or material priority. Verify shortages, pause, resume, shared lab/field progress, synchronized payments and no duplicate spending.
- New-profile conveyors can be researched, crafted, placed and connected without Lab research/kits. Sorter cannot be crafted without Sorting logistics. Legacy profile retains its valid original gating. Existing direct connections and transport tests remain valid.
- New-profile cheaper equipment's derived solid value equals inputs; craft/dismantle cannot generate scrap. Verify inventory and placed equipment recovery, including legacy profile saves and committed jobs.
- Queue accepts a valid planned prerequisite chain; rejects a missing ancestor, invalid reorder and duplicate. Removing a prerequisite follows explicit cascade confirmation and preserves ledgers. Locked heads cannot advance. Valid planned queues survive save/load.
- Material planner handles shared intermediates, partial contributions, held stock, committed jobs, missing recipes and current inventory without double counting. Preview does not mutate gameplay. Cross-navigation respects cancellation and existing input ownership.
- Guide handles every early milestone, alternative research order, already-queued research, pause, craft interruption, generator/connection errors, depletion, output blockage and advanced saves. Dismiss/reopen, controls/rebinding, focus and narrow layouts work. No objective completion grants gameplay state.
- Save/load, import/export, old profile compatibility, new profile persistence, recovery and corrupt-save handling pass. No hidden/offline production or time advancement while paused.

### 12.2 End-to-end browser routes

Use existing test runner and repository commands, not a guessed CI workflow. Exercise real UI controls and authoritative gameplay where practical, with no debug grants or pre-unlocked fixtures for the paid acceptance route. Fixtures remain appropriate for targeted state/regression tests.

1. Fresh new-profile run: gather scrap, research/craft/equip prybar, produce plates/wire/parts, build MiniFab, request an automated item and close the field kit while work continues.
2. Continue from the same run: research either renewable route and extraction; craft and place generator, extractor and cable, connect and collect actual mined scrap. Use current map and valid port/build constraints.
3. Research Basic logistics and Mixed recycling without labs or kits. Craft/place belt and recycler, align facing ports and power the recycler. Verify extracted scrap travels along the actual line and produces output. Collect output and handle full buffers. Continue to Basic fabrication and verify laboratory and sorter progression remains reachable.
4. Repeat with the alternative renewable source and with an adverse power interval; guidance diagnoses shortages without trapping the player.
5. Load an early in-progress original-profile run and an advanced original-profile run. Verify retained payments, item values, queue, committed jobs and guidance. New-profile planned queue survives round-trip. Test hide/reopen and play without guide.

### 12.3 Human playtest / comparison

Start separate clean original and revised runs; use comparable initial map/configuration. Ask new players to progress naturally without a stopwatch-visible objective. Record optional elapsed active-play milestones, not wall time while paused or hidden, and observe what players actually do. If feasible record the first prybar, first MiniFab output, first powered extractor output, first transferred recycler input and first recycler output; measure menu time, navigation count, stock shortage loops, idle waits and missteps separately. Do not count all menu time as bad: planning is core factory gameplay, whereas repetitive navigation and involuntary waiting are the problem.

Ask: Did you know what to do next? Did the prybar feel useful? Did the MiniFab change how you played? When did it start feeling like a factory game? What felt repetitive or confusing? Could you follow guidance without losing freedom? Did you want to expand after the first line?

Evaluate the directional targets against observations. Tune costs and timings in the TypeScript catalogue before considering a merge of mechanical and electrical research or broader economy changes. If the first line still feels slow, investigate queue/navigation friction, raw material needs, power availability and recipe batching separately.

## 13. Decisions, deferred alternatives and handoff

Agreed direction: preserve the short prybar introduction; improve tutorial; reduce early costs and delays; move world construction and basic conveyors earlier; reduce required menu switching. The reported baseline is qualitative, not a formal benchmark. Environmental component salvage is separately deferred.

Proposed design decisions supplied for agent execution, not individually playtest-approved: exact numerical values in section 4, separate mechanical/electrical technologies for the first pass, unchanged MiniFab recipe, wind-first guidance, the new Basic logistics identity, prerequisite-aware queue semantics, and the versioned legacy-profile compatibility preference. Revisit any of these only with a documented reason or fresh playtest evidence. Combining the component technologies, changing material ratios, reducing belt recipe cost, changing renewable output and adding new upgrade tiers are deliberately deferred alternatives.

Agent deliverables: implementation and tests; updated design/catalogue documents and authoring reconciliation (or pending delta); before/after paper budgets and observed playtest results clearly distinguished; compatibility decision and tests; concise list of deviations, unresolved blockers and suggested next tuning experiments. No claim of actual measured improvement until a real playthrough verifies it.

### Source baseline

Repository design and runtime files inspected for this specification: `docs/design/opening-catalogue.md`, `docs/design/player-progression.md`, `docs/design/research-catalogue.md`, `docs/design/transport-catalogue.md`, `src/content/opening.ts`, `src/content/first-factory.ts`, `src/content/factory.ts`, and `src/app/features/game/field-kit/opening-guide.ts` in Googlproxer/Scrapworks. The local working branch, Balance Lab controls and live game were not executed or verified while writing this specification. All proposed timings and costs remain initial test values. No source or repository state was modified by the author of this document.
