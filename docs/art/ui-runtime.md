# Runtime UI kit integration

Implemented 13 November 2026 from the accepted [UI kit](ui-kit.md), [Field Kit reference](../../art/ui/kit/v1/responsive.html) and [UI sprites](../../art/ui/sprites/v1/README.md).

## Shared presentation

[src/styles/_ui-kit.scss](../../src/styles/_ui-kit.scss) owns the cream/navy/steel/coral palette, local display/body font stacks, angled buttons, selected-tab coral caps, native input/dropdown surfaces, continuous progress tracks, inset wells, reinforced dialog shells and rotated title plates. [src/styles.scss](../../src/styles.scss) loads it once. Controls, typography and resets are scoped to explicit `.sw-ui` surfaces and the CDK overlay container. The game overlay, notifications and loading screens opt in; the renderer host does not. Do not scope the theme to `app-root` or `body`. `.sw-ui` also enables the theme for test fixtures or standalone previews. Component styles own their layout and state-specific presentation.

Dialog bodies scroll inside fixed frames without stretching artwork. Separate SVG edge tiles and corner pieces preserve their original silhouettes and inner corner joins. The navy fill is inset behind them; transparent exterior cuts expose the game/backdrop. Shells share a protected body inset: 20 px inside the frame's 20 px border, with a 52 px lower reservation (60 px on very short windows). `.sw-scroll-region` adds 8 px around its contents for control shadows and focus outlines, and keeps its native scrollbar inside that protected body. Controls and Graphics normally retain fixed headers/actions while their content scrolls. Compact Controls uses stacked binding rows.

Footer button pairs use `.sw-dialog-actions`. Their shells reserve a 52 px lower inset outside the scrolling region, while action rows use matching 16 px left/right insets and place their buttons at either end. This keeps the right action close to the edge while clearing the larger lower-right reinforcement. Keep this shared spacing instead of overriding it with component footer padding. At window heights up to 420 px, the lower reservation increases to 60 px, while the inner content and actions can scroll together. Labels wrap at word boundaries within their buttons, preserving left/right controller navigation between the paired actions. Save and unfinished-work confirmations use the same treatment.

The [footer comparison captures](../../art/ui/kit/v1/previews/footer-spacing/README.md) show this spacing in a wide dialog and a 320×240 window.

On short windows, the main menu lays out settings, game actions and credits in separate flow regions. Its actions scroll when needed so Save/Load cannot cover New Game or Resume after Retry.

The Field Kit defaults to 94% of viewport width and 90% of dynamic viewport height on desktop. Save, Close, the main tabs and the placeable toolbar sit outside the workbench scroll regions. The wide workbench shows the bag, recipe browser and recipe detail side by side. Below 60 rem of inner width, Inventory and Recipes become alternate work areas. Below 40 rem, the detail pane becomes its own work area. The toolbar folds behind Show toolbar on narrow or very short screens. Work-area changes retain the selected recipe and quantity. Main section changes and closing still use the existing unfinished-work confirmation. Size limits remain configurable in [variables.scss](../../src/variables.scss).

Research opens on the graph overview with selected details and the queue beside it. The graph highlights every outstanding prerequisite branch back to researched technologies. The field research control includes payment help. Below 700 px of pane width, details and the queue stack below the graph. The queue and technology state come from the save's active catalogue and worker observations.

The MiniFab crank occupies at least a quarter of the recipe detail column. The winding area sits beside the recipe preview at desktop widths and stacks below it in compact layouts. Its stationary shadow wrapper clips the transparent rotating square, so turning the arm keeps the scrollable bounds stable. The quantity selector and primary action sit below the scrolling recipe details at standard heights.

## Screen coverage

| UI area                                                | Integration                                                                                                                                                                                                                                                                   |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Main menu and HUD actions                              | Cream/coral action faces, consistent focus treatment, responsive action grouping and existing logo/backdrop.                                                                                                                                                                  |
| Boot fallback, loading and retry                       | Shared inset loading plates, chamfered progress track, green fill and existing reduced-motion behavior.                                                                                                                                                                       |
| Field Kit, manual and objective guide                  | Patterned shell, rotated title/coral wing, selected-tab caps, inset guidance and compact work-area controls.                                                                                                                                                                  |
| Inventory and equipment                                | Sprite slots with quantities and accessible item names, a separate equipped-tool slot, drag or select-and-assign interactions, and material recovery.                                                                                                                         |
| Handcrafting and MiniFab                               | Actual recipe output/ingredient sprites, batch quantities, reserved status/ingredient regions, paired batch/actions and retained request/buffer/cancellation controls.                                                                                                        |
| Winding                                                | Registered housing/arm/grip layers. The arm rotates about the actual pivot; a stationary wrapper casts its screen-space shadow. Pointer, rebindable keyboard and selected-stick input use the existing winding travel and worker commands. Resize releases an active gesture. |
| Research                                               | Kit faces for tree nodes and queue actions, existing status/selection distinctions, resource sprites in requirements and retained tree navigation.                                                                                                                            |
| Factory, transport, environment and machine inspection | Shared controls, progress, native dropdowns, resource-buffer slots and equipment/fluid illustrations. Inspector layout and side panel: see [UI kit](ui-kit.md#inspector-layout).                                                                                              |
| Pause, save/load and confirmations                     | Patterned pause shell, flowing resume/navigation actions, inset save sections with inner scrolling, treated run-name inputs and matching confirmation titles/actions.                                                                                                         |
| Graphics and Controls                                  | Patterned shells, title plates, selected tabs and kit controls throughout the existing setting/binding flows.                                                                                                                                                                 |
| Notifications and debug drawings                       | Angled inset plates and common actions; notice semantics, tones, dismissal and lifetimes remain intact.                                                                                                                                                                       |
| Asset credits                                          | Shared palette/type and title artwork on the standalone page; readable document scrolling retained.                                                                                                                                                                           |

## Runtime artwork and preparation

Run from the repository root:

```powershell
node tools/art/prepare-ui-kit.ts
```

The [preparer](../../tools/art/prepare-ui-kit.ts) copies SVG pieces into [public/assets/ui/kit/v1/](../../public/assets/ui/kit/v1/) and converts the transparent 128 px item pictures, including the [placeholders](../../art/ui/sprites/placeholders/README.md), to WebP in [public/assets/ui/items/](../../public/assets/ui/items/). It uses LF line endings for exported SVGs. A picture is only converted again when its source changes, because another computer can encode slightly different bytes. [runtime.json](../../art/ui/kit/v1/runtime.json) records every source and target along with the exported byte count and SHA-256 checksum. Unchanged assets and manifests are retained. The normal build and development entry points run this preparation automatically.

### Loading the images early

[UiImagePreloader](../../src/app/shared/ui-images/ui-image-preloader.ts) loads every UI image before a panel first shows it, so nothing pops in when the field kit or a machine window first opens:

1. The kit images (about 15 KB compressed) load after the first paint, beside the renderer's own download. The main menu, its dialogs and the HUD need them first.
2. The item pictures (0.28 MB) load when the main menu is ready, just ahead of the [game data](../plans/game-data-preloading.md). Loading them while the renderer starts held the menu back by about a third of a second on a 5 Mbps connection, because the renderer is still downloading its own files then.

Every image has low priority and stays referenced for the life of the page, so the browser reuses it without asking the server again. Add a new kit image to [KIT_IMAGES](../../src/app/shared/ui-images/kit-images.ts), and a new item picture to [ITEM_SPRITES](../../src/app/shared/item-sprite/item-sprites.ts); a test for each list fails when it does not match the files.

Large generated originals, concept screens, atlas and other reference exports stay under `art/`. The game loads individual sprite derivatives through [ItemSprite](../../src/app/shared/item-sprite/item-sprite.ts), using `NgOptimizedImage` with fixed intrinsic dimensions and proportional CSS sizing. [RecipePreview](../../src/app/features/game/recipe-preview/recipe-preview.ts) reads the real recipe data and does not issue gameplay commands or modify content definitions.

## Validation

The [runtime screenshot index](../../art/ui/kit/v1/previews/runtime/README.md) contains 20 direct captures of the integrated UI. Start with the [desktop Field Kit](../../art/ui/kit/v1/previews/runtime/field-kit.png), [compact MiniFab](../../art/ui/kit/v1/previews/runtime/field-kit-compact-minifab.png), [Controls](../../art/ui/kit/v1/previews/runtime/controls.png), [pause/save dialog](../../art/ui/kit/v1/previews/runtime/pause-saves.png) and [machine inspection](../../art/ui/kit/v1/previews/runtime/machine-inspection.png).

The [validation record](../../art/ui/kit/v1/previews/runtime/validation.json) records 217 passing focused UI tests in 28 files, successful development/production builds, ESLint and strict tooling TypeScript checks. All 19 reviewed development states and 19 production states passed AXE with zero violations and no runtime errors. Production checks also verified loaded images and horizontal overflow, with Field Kit frames contained at 1440×900, 900×760, 390×844, 320×568 and 1280×480. Small and short windows scroll inside their frames.

The loading reference was captured with JavaScript disabled. Its AXE audit uses the bootstrap with application scripts withheld, allowing the audit's own timers to run.

Detailed diagnostics remain in the ignored [local UI review](../reports/ui-kit-2026-11-13/). They use temporary browser profiles and an existing earned checkpoint, are manually invoked, and are not CI gameplay routes.

The [dialog layout references](../../art/ui/kit/v1/previews/dialog-layout/README.md) record the subsequent two-column crafting and full dialog overlap audit from 16–17 November 2026. They include production captures, short-window scrolling, expanded save/recovery sections and the loading error state. The [validation record](../../art/ui/kit/v1/previews/dialog-layout/validation.json) records 140 passing focused tests, the browser checks, development/production builds and ESLint. Crank rotation is checked for fixed scrollable bounds with pointer input in production as well as multiple visual angles. Detailed measurements remain in the ignored local diagnostic folder; browser diagnostics stay manually invoked.

The integration does not change simulation rules, scene ownership, world assets or save formats. Production dialogs retain their focus handling, input ownership, confirmation behavior and existing actions.
