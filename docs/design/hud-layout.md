# HUD layout and stability

**Status:** Phase 1 (HUD) implemented; Field Kit, research, factory overview and inspector phases follow.  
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
- Player actions are the exception: opening the Field Kit or an inspector, holding the controls key, pinning the controls list, collapsing the objective or entering build mode may change the layout.
- Salvage progress is the one bar that is not always shown (the user's decision, 18 December 2026). Salvaging is constant early on and rare once automation runs, so a permanent HUD row would dominate later play. A kit-coloured track appears in the world above the deposit or pile being salvaged, only while a cycle runs (`SalvageProgressView`). It never moves HUD elements.
- Give changing text fixed widths and tabular numbers.

## UI kit

Every HUD element uses the [UI kit](../art/ui-kit.md) pieces and no others: the [HUD panel frame](../art/ui-kit.md#hud-panels-and-status-icons) (`.sw-hud-panel`) for every panel over the world, kit icons for alert state and weather, plate faces for controls (steel for neutral status and quiet actions, cream for secondary actions, coral for primary actions), the kit's 24 px progress track with its label and value beside it, and 48 px controls. Do not add new borders, rounded chips, Unicode glyph icons or colours outside the kit tokens. New pieces go into the kit and its guide first.

## HUD regions

| Region         | Content                                                                                                                                                                                                                                                                                            |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Top left       | Objective card (title, one instruction, reserved progress row, action and help) and the background-work list, each row with a bar. Research and MiniFab (once owned) are steel plate buttons that open their field-kit tab. Salvage progress is shown in the world instead (see Layout stability). |
| Top right      | Status strip: alert icon and count (opens the factory overview), weather icon and name with the next change once forecast, day clock, Menu. Developer tools sit below it. Notifications start below the strip.                                                                                     |
| Bottom centre  | Placeable toolbar with its caption. Placement refusals appear in the caption's reserved second line.                                                                                                                                                                                               |
| Bottom corners | Controls (hold H, or click to pin) and Open field kit (Tab).                                                                                                                                                                                                                                       |

Controls, Graphics and Save & load are in the pause menu during play. Save failures and manual saves raise notifications.

## Alerts

`FactorySummary.alerts` lists placed machines whose status is `missing-input`, `no-power`, `blocked` or `depleted`. The HUD counts an alert once its status has lasted five simulation seconds, so short gaps between deliveries do not flicker the count. Problems present when a world is first shown count at once.

## Day clock

`dayClock(tick)` in `src/content/factory.ts` reads the same cycle as `renewableFactors`. A day lasts `FACTORY_SETTINGS.daySeconds` simulation seconds. Solar output rises at 06:00, peaks at 12:00 and is zero from 18:00 to 06:00. A new game starts at 12:00 on day 1.
