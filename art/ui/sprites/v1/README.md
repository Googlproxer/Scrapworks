# Scrapworks UI sprites — first pass

The first pass was generated 11 November 2026 with the built-in image_gen tool, using the title logo and Field Kit concept as style references. Item storage was added on 12 December 2026. The mixed-scrap illustration anchors the rest of the set.

Thirteen sprites for the regional progression were added on 20 December 2026: five resources, five parts and three machines. No image model was available for them, so they are hand-drawn SVGs in the same palette, navy contour, lower-right edge and top-left light. They are flatter and cleaner than the painted originals; regenerate them as a painted pass if the difference shows in play.

Open the [gallery](index.html) for each sprite at 128 px and comparisons at 32, 48 and 64 px on navy, cream and green. The [contact sheet](contact-sheet.png) shows the complete set.

## Files

| Location                                                       | Purpose                                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [sources/](sources/)                                           | 32 untouched generated PNG originals with their alpha and metadata, and 13 hand-drawn SVG originals. |
| [png/64/](png/64/), [png/128/](png/128/), [png/256/](png/256/) | Individual square transparent PNGs, named by stable content ID.                                      |
| [atlas.png](atlas.png)                                         | Transparent 2048 × 1536 atlas, eight columns of 256 px cells.                                        |
| [atlas.json](atlas.json)                                       | Per-ID frame coordinates, export paths, source bounds, dimensions and SHA-256 checksums.             |
| [generation.json](generation.json)                             | Exact prompts, references and generation locations; subjects of the hand-drawn SVGs.                 |
| [index.html](index.html)                                       | Standalone local gallery; works directly from a file URL.                                            |
| [contact-sheet.png](contact-sheet.png)                         | Labelled overview for review; labels and card backgrounds are separate from the transparent sprites. |

## Coverage and bindings

All 43 current item, resource and placeable IDs are covered. Their filenames use the IDs from [opening content](../../../../src/content/opening.ts) (including the regional catalogue), [resource IDs](../../../../src/contracts/world.ts), [factory blueprints](../../../../src/content/first-factory.ts) and [environment blueprints](../../../../src/content/environment.ts).

| Group                      | Sprite IDs                                                                                                                       |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Resources and materials    | `scrap`, `coal`, `iron-ore`, `copper-ore`, `silica`, `lithium-salt`, `tourmaline`, `plate`, `wire`                               |
| Components and consumables | `mechanical-part`, `electrical-part`, `copper-coil`, `frame`, `gearbox`, `circuit-board`, `research-kit`, `survey-kit`           |
| Tools                      | `prybar` — the currently implemented equipable tool                                                                              |
| Fabrication and research   | `basic-fabricator`, `medium-fabricator`, `advanced-fabricator`, `coal-smelter`, `smelter`, `recycler`, `extractor`, `laboratory` |
| Power                      | `solar-panel`, `wind-turbine`, `power-connection`, `battery`, `coal-generator`                                                   |
| Transport                  | `conveyor`, `sorter`, `item-storage`                                                                                             |
| Water systems              | `water-pump`, `pipe`, `pipe-junction`, `water-treatment`, `water-tank`, `water-return`                                           |
| Restoration                | `greenhouse`, `air-scrubber`                                                                                                     |

Three supplemental sprites bring the total to 45:

- `mini-fabricator` illustrates the built MiniFab, its `base-minifab` recipe and the unequipped `minifab` item.
- `water-clean` and `water-untreated` illustrate water-quality states. Water remains a fluid in the simulation.

These assets are UI illustrations for inventory, recipes, toolbar choices and inspection panels. They do not change the 3D world, machine models, content definitions or gameplay.

## Visual rules

Use chunky asymmetric silhouettes, angular cream panels, blue-steel structures, dark navy contours and restrained coral reinforcements. Broad painted light and shadow planes follow the top-left light direction. Copper distinguishes recovered wire; green foliage identifies the greenhouse; the water states use blue and muted green-blue.

Recognisable working parts distinguish machinery: the MiniFab carries a side crank, the basic fabricator is an open press, the medium fabricator is enclosed, the recycler has a large hopper, and the extractor exposes its auger. Details are simplified for small UI sizes. This first pass supplies one illustration per current item, rather than machinery-generation variants.

Keep names, quantities, selection marks, rarity/state indicators and focus outlines in the UI layer. Use the accessible item name on the owning control; a decorative image beside the same visible name can use empty alt text. Water-quality labels should remain visible alongside the indicators.

The PNGs include transparent padding and object shading. They contain no inventory cell, scenic ground plane, or separate cast ground shadow. Render them without stretching: use the supplied square canvas with a 1:1 aspect ratio. Prefer a 128 px source for 48–64 CSS pixels on a high-density display, or 256 px for larger inspection views. The 64 px export is suitable for small 1× displays.

## Rebuild derivatives

From the repository root:

```powershell
node tools/art/prepare-ui-sprites.ts
```

The [TypeScript preparation tool](../../../../tools/art/prepare-ui-sprites.ts) checks coverage directly against the static catalogue declarations. It reads the generated sources, finds visible bounds while ignoring the generator's nearly transparent alpha=1 padding noise, crops only the surrounding padding, proportionally resizes to at most 84% of each square, and centers the result. It retains the in-bound colors and alpha, and does not repaint the art or modify the originals.

The same command regenerates all PNG sizes, the atlas and metadata, the contact sheet, and the gallery. It verifies source alpha, clear visible margins and decoded export dimensions. The [runtime UI integration](../../../../docs/art/ui-runtime.md) uses the 128 px exports in the game. Its preparation command copies that runtime subset and leaves these sources unchanged.

To generate another visual pass, retain these originals and create a sibling version directory. The SVG originals can be edited directly; the preparation command rasterises them at their 1024 px size. The exact prompt set is in [generation.json](generation.json); generation itself is separate from the deterministic derivative command.
