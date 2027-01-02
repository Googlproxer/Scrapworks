# Scrapworks UI sprites — first pass

The first pass was generated 11 November 2026 with the built-in image_gen tool, using the title logo and Field Kit concept as style references. Item storage was added on 12 December 2026. The mixed-scrap illustration anchors the rest of the set.

On 20 December 2026, the built-in image_gen tool repainted the 13 regional progression sprites using the original v1 sprites as style references. The [first PR #41 commit](https://github.com/Googlproxer/Scrapworks/tree/54b7e90ac36079d8f300f43f94af7fd75c0f3ac3/art/ui/sprites/v1) preserves the hand-drawn SVG inputs and the raster previews used as subject references.

On 2 January 2027, Gemini made the 15 pictures that were missing or still placeholders. Most share one of two sheets, which costs far less than one request per picture; the [sheets](sheets/) are kept and [cut up by a script](#add-pictures-from-a-sheet).

Open the [gallery](index.html) for each sprite at 128 px and comparisons at 32, 48 and 64 px on navy, cream and green. The [contact sheet](contact-sheet.png) shows the complete set.

## Files

| Location                                                       | Purpose                                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [sources/](sources/)                                           | All 60 PNG originals with their alpha. The 15 from sheets are cut out of them.                       |
| [sheets/](sheets/)                                             | Generated sheets that hold several sprites on a magenta background.                                  |
| [png/64/](png/64/), [png/128/](png/128/), [png/256/](png/256/) | Individual square transparent PNGs, named by stable content ID.                                      |
| [atlas.png](atlas.png)                                         | Transparent 2048 × 2048 atlas, eight columns of 256 px cells.                                        |
| [atlas.json](atlas.json)                                       | Per-ID frame coordinates, export paths, source bounds, dimensions and SHA-256 checksums.             |
| [generation.json](generation.json)                             | Exact prompts, reference inputs and locations of the generated originals.                            |
| [index.html](index.html)                                       | Standalone local gallery; works directly from a file URL.                                            |
| [contact-sheet.png](contact-sheet.png)                         | Labelled overview for review; labels and card backgrounds are separate from the transparent sprites. |

## Coverage and bindings

All 58 current item, resource and placeable IDs are covered. Their filenames use the IDs from [opening content](../../../../src/content/opening.ts) (including the regional catalogue), [resource IDs](../../../../src/contracts/world.ts), [factory blueprints](../../../../src/content/first-factory.ts), [vehicles](../../../../src/content/vehicles.ts) and [environment blueprints](../../../../src/content/environment.ts).

| Group                      | Sprite IDs                                                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resources and materials    | `scrap`, `coal`, `iron-ore`, `copper-ore`, `silica`, `lithium-salt`, `tourmaline`, `plate`, `wire`, `ceramic`, `glass`                                                                          |
| Components and consumables | `mechanical-part`, `electrical-part`, `copper-coil`, `frame`, `gearbox`, `circuit-board`, `research-kit`, `survey-kit`, `ecology-kit`, `planter`, `seedling-tray`, `canister`, `water-canister` |
| Tools                      | `prybar` — the currently implemented equipable tool                                                                                                                                             |
| Fabrication and research   | `basic-fabricator`, `medium-fabricator`, `advanced-fabricator`, `coal-smelter`, `smelter`, `recycler`, `extractor`, `deep-extractor`, `laboratory`                                              |
| Power                      | `solar-panel`, `wind-turbine`, `power-connection`, `battery`, `coal-generator`, `power-pylon`                                                                                                   |
| Transport                  | `conveyor`, `sorter`, `item-storage`, `depot-storage`, `scrap-buggy`                                                                                                                            |
| Water systems              | `water-pump`, `pipe`, `pipe-junction`, `water-treatment`, `water-tank`, `water-return`, `canning-station`                                                                                       |
| Restoration                | `greenhouse`, `heated-greenhouse`, `glasshouse`, `nursery`, `air-scrubber`                                                                                                                      |

Three supplemental sprites bring the total to 60:

- `mini-fabricator` illustrates the built MiniFab, its `base-minifab` recipe and the unequipped `minifab` item.
- `water-clean` and `water-untreated` illustrate water-quality states. Water remains a fluid in the simulation.

These assets are UI illustrations for inventory, recipes, toolbar choices and inspection panels. They do not change the 3D world, machine models, content definitions or gameplay.

## Visual rules

Use chunky asymmetric silhouettes, angular cream panels, blue-steel structures, dark navy contours and restrained coral reinforcements. Broad painted light and shadow planes follow the top-left light direction. Copper distinguishes recovered wire; green foliage identifies the greenhouse; the water states use blue and muted green-blue.

Recognisable working parts distinguish machinery: the MiniFab carries a side crank, the basic fabricator is an open press, the medium fabricator is enclosed, the recycler has a large hopper, the extractor exposes its auger, and the deep extractor is a tall square derrick. Details are simplified for small UI sizes. This first pass supplies one illustration per current item, rather than machinery-generation variants.

Keep names, quantities, selection marks, rarity/state indicators and focus outlines in the UI layer. Use the accessible item name on the owning control; a decorative image beside the same visible name can use empty alt text. Water-quality labels should remain visible alongside the indicators.

The PNGs include transparent padding and object shading. They contain no inventory cell, scenic ground plane, or separate cast ground shadow. Render them without stretching: use the supplied square canvas with a 1:1 aspect ratio. Prefer a 128 px source for 48–64 CSS pixels on a high-density display, or 256 px for larger inspection views. The 64 px export is suitable for small 1× displays.

## Add pictures from a sheet

Ask the generator for an even grid on flat magenta (`#FF00FF`), one object to a cell with clear gaps, and no magenta or pink in the objects. Show it several finished sprites laid out in the same grid. Ask for thick outlines and a few oversized parts, because fine detail disappears at 48 px.

Save the sheet in `sheets/`, then add it to `sheets` and its sprites to `assets` in [generation.json](generation.json). `cells` lists the sprite IDs from left to right and top to bottom, with `null` for a cell to skip. Then run:

```powershell
node tools/art/split-sprite-sheets.ts
```

The [splitter](../../../../tools/art/split-sprite-sheets.ts) turns the magenta transparent, including its share of soft edges, and writes each sprite to `sources/`. It stops if a sprite touches the edge of its cell. Rebuild the derivatives afterwards.

## Rebuild derivatives

From the repository root:

```powershell
node tools/art/prepare-ui-sprites.ts
```

The [TypeScript preparation tool](../../../../tools/art/prepare-ui-sprites.ts) checks coverage directly against the static catalogue declarations. It reads the generated sources, finds visible bounds while ignoring the generator's nearly transparent alpha=1 padding noise, crops only the surrounding padding, proportionally resizes to at most 84% of each square, and centers the result. It retains the in-bound colors and alpha, and does not repaint the art or modify the originals.

The same command regenerates all PNG sizes, the atlas and metadata, the contact sheet, and the gallery. It verifies source alpha, clear visible margins and decoded export dimensions. The [runtime UI integration](../../../../docs/art/ui-runtime.md) uses the 128 px exports in the game. Its preparation command copies that runtime subset and leaves these sources unchanged.

To generate another visual pass, retain these originals and create a sibling version directory. The exact prompt set is in [generation.json](generation.json). Generation is separate from the deterministic derivative command.
