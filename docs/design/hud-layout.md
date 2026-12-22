# HUD layout and stability

**Status:** Phase 1 (HUD), phase 2 (problems list), phase 3 (Field Kit Inventory & Crafting) and phase 4 ([Research](../art/ui-kit.md#research-layout)) implemented; factory overview and inspector phases follow.  
**Date:** 17 December 2026  
**Related:** [UI/UX overhaul](scrapworks-ui-ux-overhaul.md)

The gameplay UI sorts information into three tiers:

- **Glance**: always on screen, numbers and icons only. The status strip shows the machine alert count, current weather and the day clock, then Menu.
- **Act**: shown only when relevant, such as the placement caption under the toolbar and the current objective.
- **Dig**: the Field Kit and inspectors, opened by the player. Explanations live behind help and in the Field Manual.

## Layout stability

Stability is a primary metric. Nothing appears, disappears or changes size unless the player caused it.

- Reserve space for every status, progress and feedback element. Idle states show an empty bar, a dash or "Idle".
- Show progress as a bar rather than a text percentage. Never place a progress bar inside a collapsible section.
- Player actions are the exception: opening the Field Kit or an inspector, selecting a technology (its detail drawer), holding the controls key, pinning the controls list, collapsing the objective or entering build mode may change the layout.
- Salvage progress is the one bar that is not always shown (the user's decision, 18 December 2026). Salvaging is constant early on and rare once automation runs, so a permanent HUD row would dominate later play. A kit-coloured track appears in the world above the deposit or pile being salvaged, only while a cycle runs (`SalvageProgressView`). It never moves HUD elements.
- Give changing text fixed widths and tabular numbers.

## UI kit

Every HUD element uses the [UI kit](../art/ui-kit.md) pieces and no others: the [HUD panel frame](../art/ui-kit.md#hud-panels-and-status-icons) (`.sw-hud-panel`) for every panel over the world, kit icons for alert state and weather, plate faces for controls (steel for neutral status and quiet actions, cream for secondary actions, coral for primary actions), the kit's 24 px progress track with its label and value beside it, and 48 px controls. Do not add new borders, rounded chips, Unicode glyph icons or colours outside the kit tokens. New pieces go into the kit and its guide first.

## HUD regions

| Region         | Content                                                                                                                                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top left       | Objective card (title, one instruction, reserved progress row, action and help) and the background-work list, each row with a bar. Research and MiniFab (once owned) are steel plate buttons that open their field-kit tab. Salvage progress is shown in the world instead (see Layout stability). |
| Top right      | Status strip: alert icon and count (opens the problems list), weather icon and name with the next change once forecast, day clock, Menu. Developer tools sit below it. Notifications start below the strip.                                                                                        |
| Bottom centre  | Placeable toolbar with its caption. Placement refusals appear in the caption's reserved second line.                                                                                                                                                                                               |
| Bottom corners | Controls (hold H, or click to pin) and Open field kit (Tab).                                                                                                                                                                                                                                       |

Controls, Graphics and Save & load are in the pause menu during play. Save failures and manual saves raise notifications.

## Alerts and the problems list

`factoryProblems` (`src/app/features/game/factory-problems/`) combines `FactorySummary.alerts`, the placed machines whose status is `missing-input`, `no-power`, `blocked` or `depleted`, with conveyors and sorters whose status is `incompatible` (holding an item nothing downstream accepts), which the player reads as "Jammed". Blocked belts are left out because the full or stopped machine downstream raises its own alert, and a belt with no outgoing connection can be a deliberate pick-up point. A problem counts once its status has lasted five simulation seconds, so short gaps between deliveries do not flicker the count. Problems present when a world is first shown count at once.

A jammed conveyor is left out while the machine or sorter it feeds is itself listed, so one stoppage is one row (`withoutRepeatedJams`). This compares settled problems only: if the machine keeps running from another input, or its own alert has not settled, the conveyor stays listed. A jammed sorter always keeps its row because its filters are usually the fix.

`FactoryProblemsService`, provided beside the game runtime, owns that settled list so the HUD count, its problems list and the Field Kit's Factory tab always agree, including while the Field Kit hides the strip.

- **Problems list.** The alert button toggles a HUD panel under the status strip. It overlays the world and notifications and never moves the strip; Escape, or focus leaving it, closes it and Escape returns focus to the alert button. The same list heads the Factory tab under "Needs attention". Each row shows the building's sprite, name, reason and distance, then two icon actions. Rows sort nearest first. An empty list shows a single all-clear row.
- **Locate** marks the building in the world with a coral chevron and a tall beam drawn over terrain (`LocateBeaconView`) and returns the player to the world (closing the Field Kit if needed). Pressing it again clears the mark. The mark also clears once the player is within reach or the problem resolves.
- **Inspect** opens the machine inspector. It works for any building the camera shows; the action is disabled while the building is off screen and its tooltip says so. Terrain or buildings in front of it do not count as hiding it.

## Day clock

`dayClock(tick)` in `src/content/factory.ts` reads the same cycle as `renewableFactors`. A day lasts `FACTORY_SETTINGS.daySeconds` simulation seconds. Solar output rises at 06:00, peaks at 12:00 and is zero from 18:00 to 06:00. A new game starts at 12:00 on day 1.
