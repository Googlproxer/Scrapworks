# Scrapworks: Show, don't tell — UI/UX and onboarding overhaul

**Status:** Largely implemented; the [HUD layout](hud-layout.md) and [UI kit](../art/ui-kit.md) own the current interface, and later decisions there replace details below. A fresh human playtest of the opening remains open.  
**Date:** 6 December 2026  
**Platform:** Browser-based Scrapworks (Angular/TypeScript UI and worker-owned gameplay).  
**Related:** [Opening progression and onboarding redesign](scrapworks-opening-progression-redesign.md).

## 1. Motivation and scope

The revised opening is substantially smoother. The latest player reported reaching a conveyor-fed recycler supplied by an extractor in approximately 8–10 minutes while progressing quickly through the tutorial. This is a subjective playtest observation, not a benchmark.

The next issue is interaction and presentation, not progression speed: too much text, insufficient visual focus, clunky equipment assignment, cumbersome quantity selection, cramped Field Kit panes, overflow/scrolling, and an unclear research graph.

**Design principle: Show → Do → Reward → Explain on demand.** The player should understand what to do by looking at the game. Keep the existing contextual tutorial buttons that open relevant panels with selections and quantities prefilled; these are a successful feature.

This milestone is predominantly a UI/interaction redesign. Preserve the revised balance, content IDs, simulation authority, research payments, crafting semantics, and existing save compatibility. Environmental component salvage, further progression rebalancing, machine upgrade stages, and terrain changes are outside scope.

The specific dimensions, shortcut combinations and styles below are proposed implementation defaults, not rigid art specifications.

## 2. Contextual tutorial

Replace instruction paragraphs and repeated explanations with a compact contextual objective:

- Short title and one active instruction, normally a single line.
- Numeric progress or a small progress bar when meaningful.
- One prominent contextual action button. Retain existing navigation, selected recipe/technology and prefilled quantity behaviour; the player still performs or confirms the actual action.
- Optional help icon with explanation and relevant controls. Move the existing reason text into this help rather than appending it to the main instruction.
- A brief, non-blocking visual highlight on the target control, relevant item, build ghost or connection port. Avoid permanent flashing, forced pauses, modal tours and blocking unrelated actions.
- Show completion with a check, concise feedback and the next objective automatically.

Example: **Your first tool** → Collect scrap 8/8 (check) → Research Improvised Tools (active) → Craft a prybar (upcoming). Main button: **Research**. Clicking selects the correct technology and highlights its queue action. Upon completion, the main button becomes **Craft**, preselecting the prybar recipe. In-world salvage, placement, rotation, power and material connection objectives should favour spatial indicators over written procedures.

Keep guidance dismissible/reopenable, and derive completion from authoritative gameplay, including advanced/loaded runs. Do not add compulsory tutorial actions or reset progress. Keep short background research/MiniFab progress indicators, expandable for detail; hide idle or irrelevant status. The Field Manual remains available for comprehensive explanations. Ensure highlights work with keyboard/controller navigation, reduced-motion settings and accessible focus.

Relevant existing code: `src/app/features/game/field-kit/opening-guide.ts`, `field-kit.component.html`, `field-kit.component.scss`, and the existing material-plan/navigation implementation. The inspected template currently concatenates objective instruction and reason; it also uses expandable work statuses. Reuse the underlying data/actions rather than reimplementing tutorial state.

## 3. Inventory, equipment and toolbar

Replace the separate, cumbersome Equipable assignment workflow with direct manipulation from the inventory grid. The toolbar should be a visible extension of the inventory, with eight numbered slots (retain existing hotkeys).

| Interaction | Expected behaviour |
| --- | --- |
| Drag placeable from inventory onto toolbar slot | Assign the item type; inventory quantity stays unchanged. |
| Drag toolbar slot onto another | Swap assignments, including empty slots. |
| Drag toolbar assignment outside toolbar | Clear assignment on an intentional valid clear drop; a cancelled drag or invalid drop leaves state unchanged. |
| Drag tool onto separate tool/equipment slot | Equip through existing validated tool rules. |
| Hover/focus item | Show name, quantity, purpose and available actions. |
| Press 1–8 | Select toolbar slot, as currently implemented. |

The toolbar is a stock reference, not a second inventory. Show live quantity; retain a depleted assignment with an unmistakable unavailable/zero appearance so replenishment restores usability automatically. Never spend or duplicate stock merely by assigning or swapping. Placement continues to consume an actual owned item through the worker. Preserve first-prybar auto-equip and existing tool replacement/inventory capacity rules.

Use existing Scrapworks item sprites, a drag preview, highlighted valid targets and concise rejection feedback. Keep the same toolbar accessible while the Field Kit is open; render a shared view if necessary, not a second state authority. Provide click/select then assign, keyboard and controller alternatives to dragging, and an explicit clear action. Prevent browser text/image dragging, pointer capture conflicts with world controls and accidental placement. Route accepted drops through existing validated commands or a narrowly scoped atomic swap command if needed; cancellation must be non-mutating.

Illustrative layout: a 6×4 grid for the current 24 bag slots, separate equipped-tool slot, eight numbered toolbar slots below. Preserve the actual configured inventory dimensions if they change.

## 4. Reusable quantity selector

Apply a consistent compact quantity control across handcrafting, MiniFab requests and applicable machine/inventory transfers.

| Input on + / − | Adjustment |
| --- | ---: |
| Ordinary click | 1 |
| Shift + click | 5 |
| Ctrl + click | 10 |
| Ctrl + Shift + click | 50 |
| Direct numeric entry | Exact quantity |
| Max | Maximum valid quantity for the current context |

Both plus and minus use the same multiplier. Ctrl+Shift takes precedence over either individual modifier. Consider Command as a platform-appropriate equivalent where browser behaviour permits. Support direct typing, accessible keyboard increment/decrement, and visible optional preset buttons where space allows. Keep the control compact; avoid adding a row of redundant buttons to every panel.

Clamp to the applicable limits (including item stack/batch policy and existing command bounds). Do not assume a universal batch cap of 100: use recipe/executor/transfer-specific rules. Preserve the MiniFab's ability to request a valid batch that waits for resources, including automatic precursor production. Handcrafting/transfer affordability and capacity constraints must remain accurate. Max should be labelled or explained according to the context (maximum valid request versus maximum immediately affordable/transferable quantity). Do not submit on a modifier click; the existing craft/request button remains the commit action.

Tooltip example: “Click ±1 · Shift ±5 · Ctrl ±10 · Ctrl+Shift ±50”. Ensure Enter commits an edited quantity rather than unexpectedly submitting a recipe. Show invalid/empty entry handling, current requested quantity, material costs and shortages immediately.

## 5. Field Kit: primary gameplay workspace

Treat the Field Kit as a large workbench, not a small dialogue. Desktop target: roughly 94% viewport width and 90% available height, adapting to smaller screens and browser zoom. These are starting values; retain usable margins and ensure the toolbar and exit control remain accessible.

Maintain the existing tabs (Inventory & Crafting, Research, Factory, Field Manual), but use a compact header and visible, stable primary actions. Avoid wasting the added space on more text. Suggested desktop arrangement:

```
┌─────────────────────────────────────────────────────────────┐
│ Field Kit                         Save / Close              │
│ Inventory & Crafting | Research | Factory | Field Manual    │
├─────────────────┬───────────────────┬───────────────────────┤
│ Inventory       │ Recipes           │ Selected recipe       │
│ 24-slot grid    │ Category filters  │ Output sprite         │
│ Equipped tool   │ Icon grid         │ Ingredients / counts  │
│                 │                   │ Quantity / duration   │
│                 │                   │ Craft / Request       │
├─────────────────┴───────────────────┴───────────────────────┤
│                  1  2  3  4  5  6  7  8                    │
└─────────────────────────────────────────────────────────────┘
```

- Inventory: item sprites, stack counts, equipment and toolbar; labels on focus/hover.
- Recipe browser: compact category filters and icon grid; selected, locked and unavailable treatments.
- Recipe detail: visual inputs/outputs, quantity, duration, status and primary action. Use an expandable material plan for full raw-input breakdown.
- Research: graph-first workspace, compact selected details and queue.
- Factory: machine icons, production/power summaries and statuses, expandable details.
- Manual: searchable or clearly grouped optional reference, not a required workflow.

Use one scroll owner per long list/detail region; avoid nested scroll traps and horizontal overflow. Sticky or otherwise persistent primary action areas must not cover content. Responsive narrow layouts may use focused subpanes or drawers, preserving selection, quantity and active jobs on navigation. Existing handcraft interruption confirmation/refund behaviour remains authoritative. Do not cancel a job just because a responsive subpane changes.

Existing `field-kit.component.scss` uses a centred max-width shell, max height of 840px and a two-column workbench, plus narrow/short viewport rules. Audit those constraints and shared design tokens. Keep the cream/navy/coral visual identity and existing sprites, without inflating headings or shrinking text to fit.

## 6. Research tree overhaul

The tree is a progression map, not a textual catalogue. It must be easy to distinguish states and see the path to a desired capability.

### 6.1 Visual states

| State | Treatment |
| --- | --- |
| Researched | Green check, clearly finished border and normal saturation. |
| Available | Warm/cream border and unlock/ready icon; all prerequisites researched, regardless of stock. |
| Researching | Progress bar, active icon, distinct accent. |
| Locked | Muted but legible node and lock icon. |

Queued position, selected focus, missing stock/history, and paused/waiting status are independent overlays/indicators, not competing base states. Queued-but-locked technologies may be planned under existing queue rules. Do not misrepresent prerequisite eligibility as material affordability. Keep a compact legend. Never use colour alone; maintain contrast and accessible names.

### 6.2 Dependency highlighting

When selecting a technology, highlight all outstanding required prerequisite branches back to the researched frontier. A technology may need multiple parents: show all, not just a shortest path.

Algorithm:
1. Start from the selected ID in the active catalogue.
2. Traverse its required ancestors, deduplicating IDs/edges; stop traversing a branch once its researched frontier is reached.
3. Highlight the selected node, every unfinished required ancestor, the researched boundary nodes, and the actual traversed edges.
4. Make immediately available frontier technologies especially identifiable.
5. Dim unrelated nodes and edges without hiding them or preventing selection.
6. For an already researched selection, show its selected state without implying unfinished requirements. Clear selection to restore the overview.

Update when ledgers change without resetting zoom/pan, selection or graph focus. Respect the save's active catalogue and its prerequisite topology. Clicking a node must remain possible even while dimmed. A compact outstanding-prerequisite list in the detail pane is a useful accessible fallback. No automatic research queue mutation merely from selection.

### 6.3 Layout

Prefer a curated layout for the deliberately authored tree, with stable left-to-right research depth columns, clear industrial/energy/logistics/restoration grouping and reserved routing space. Use orthogonal edge segments and deliberate bends; minimise crossings, avoid lines through cards, and distinguish unavoidable crossings without making false junctions. Highlight edges above dimmed edges. Preserve pan, zoom, fit/reset and keyboard navigation; don't move nodes as research completes.

Validate the layout against each supported catalogue, including the earlier version with combined sorting/conveyors and the revised basic-logistics branch. A missing curated coordinate must have a deterministic fallback or explicit development validation, not an invisible technology.

### 6.4 Selected technology and queue

Replace repetitive paragraphs with icon-based costs, outstanding counts, progress, unlock sprites and one clear primary queue action. Use concise status text when needed. Separate research contribution costs from subsequent construction costs. Show actual bag stock, invested amount and history eligibility distinctly when relevant. Keep detailed prerequisites, raw-material planning, future branches and research semantics available through progressive disclosure.

The queue should remain visible and compact (ordinal, icon/name, progress/state, accessible reorder/remove controls), with long queues scrolling inside their region. Retain existing prerequisite-aware queue validation and payment semantics; removing/reordering retains invested work as it does today. Keep the field research enable/pause control and a tooltip explaining irreversible payments.

Relevant code: `src/app/features/game/field-kit/research-panel/` and its technology-tree component. The inspected research panel repeats inputs, prerequisites, history, unlocks, lab explanation and queue details; consolidate rather than duplicate.

## 7. Visual recipes and machine UI

Establish a shared visual recipe pattern: item sprites with amounts → output sprite with amount; show duration, available/required counts, missing-input indicators, and an obvious action. For example, two plate icons/quantity → one mechanical part. Use actual runtime recipe values and executor-specific precursor requirements. Do not imply that inventory availability equals research eligibility or that blocked output has been lost.

Apply the same language to research costs, machine inspectors, material shortages, build previews, connection ports, power requirements and factory summaries. Machine status should be legible at a glance (running, idle, no power, missing input, blocked, disabled, depleted); tooltip or expandable detail explains why and the remedy. Keep safety-critical or irreversible-action information visible when it matters, including handcraft cancellation/refunds and research expenditure. Do not replace critical warnings with hover-only information.

## 8. Shared tooltip and focus system

| Target | On-demand help |
| --- | --- |
| Item sprite | Name, purpose, quantity |
| Recipe | Ingredients, output, duration |
| Locked technology | Missing prerequisites |
| Disabled action | Exact reason and remedy |
| Quantity control | Modifier shortcuts and limits |
| Machine status | Cause and suggested remedy |
| Power/material port | Connection requirements |
| Tutorial help | Expanded objective explanation |

Use a consistent tooltip component with viewport-aware placement, hover/focus support, dismissal and controller/touch-accessible alternatives. Tooltips should not obscure their trigger or steal input. Focus indicators must be clear; accessible names and status announcements must not depend on tooltip visibility. Avoid an overwhelming number of simultaneously visible tooltips. Reuse existing input binding labels rather than hardcoding remappable controls.

## 9. Delivery sequence

1. Field Kit sizing/layout and responsive shell.
2. Shared icon slots, quantity controls, tooltips and visual recipe components.
3. Inventory drag/drop and toolbar interaction.
4. Research layout, state treatments and prerequisite highlighting.
5. Tutorial brevity and contextual highlights; retain existing navigation shortcuts.
6. Remaining machine/factory/status cleanup.
7. Browser accessibility, regression and human UX playtests.

Keep each phase reviewable. Reuse the Angular component architecture, UI tokens and sprites; simulation commands remain validated by the worker. Avoid broad balance or save migrations unless a genuinely necessary compatibility issue is found and documented.

## 10. Acceptance and verification

- A new player can follow the opening without reading long paragraphs; each objective visibly points to the next action and existing prefill shortcuts still work.
- Experienced players can dismiss guidance and proceed normally; advanced saves do not replay completed steps.
- Assign, swap, clear and equip through drag/drop and accessible alternatives; verify unchanged bag quantities for toolbar-only actions, zero-stock assignments, invalid drops, cancellation, tool replacement and save/reload.
- Verify quantity ±1/5/10/50, direct input, Max, both directions, min/max, different batch limits, shortages and MiniFab waiting. No accidental command submission or browser shortcut conflict.
- At representative desktop sizes (1920×1080, 1366×768, 1280×720), browser zoom and narrow/short screens, common tasks do not require scrolling to reach primary actions. No clipped labels, overlapping controls, nested scroll traps or lost focus.
- For each active catalogue, validate every node and dependency edge; test branching/diamond ancestors, researched frontier, locked/available/queued/active status, selection changes, research completion, and pan/zoom retention.
- Visual recipes accurately distinguish quantities, shortages, research payments, construction costs and actual production requests.
- Keyboard/controller paths, accessible names, focus order, reduced motion, contrast and tooltips remain usable; world input does not leak through the Field Kit or drag operations.
- Existing research, MiniFab, inventory, placement, transport, save and cancellation/conservation regression tests still pass. Preserve deterministic simulation and no offline progress.
- Repeat fresh opening playtests and record time, number of panel switches, moments of confusion, and unnecessary scrolling. The earlier ~8–10-minute run is a qualitative reference, not a fixed acceptance timer. The principal measure is reduced friction and improved comprehension without sacrificing functionality.

## 11. Design boundaries and follow-up

This is a proposed UX direction, not verified final artwork or measured browser performance. The earlier conversation's illustrative interface mockups are translated into textual layout and interaction rules here; interactive chat demos are not production assets. The exact typography, spacing, graph routing and responsive breakpoints should be refined against the live browser build, existing art direction and user testing. No simulation rebalance is requested.
