# Art bible

How Scrapworks should look, and the rules that keep new art consistent. [Start here](README.md) for the other art pages. The [asset list](asset-list.md) says what still needs making.

**In one paragraph:** a damaged, dusty planet slowly turns green around a factory built from salvage. The world is fully 3D, seen from above at an angle, and looks hand painted: broad flat colours, a few clear shadow shapes and very little fine detail. Cream, navy and coral tie the character, machines and interface together.

![Concept of a working factory with painted machines, belts and the coral-suited engineer](../../art/concepts/m10-2026-11-12/previews/02-factory.webp)

_Target look for the factory. Concept art, not a screenshot._

## Contents

- [Five rules for everything](#five-rules-for-everything)
- [Painted finish](#painted-finish)
- [Colours](#colours)
- [Camera and scale](#camera-and-scale)
- [Machines](#machines)
- [Connections and carried items](#connections-and-carried-items)
- [Deposits](#deposits)
- [The land and its recovery](#the-land-and-its-recovery)
- [The engineer](#the-engineer)
- [Vehicles and tools](#vehicles-and-tools)
- [Effects and feedback](#effects-and-feedback)
- [Interface](#interface)
- [From concept to game](#from-concept-to-game)
- [Open questions](#open-questions)

## Five rules for everything

1. **Readable from above first.** Judge every asset at normal play distance before looking at it up close.
2. **Shape before colour, colour before detail.** Two things that do different jobs need different outlines, not only different colours.
3. **Flat and painted.** Broad colour areas, a few separate shadow shapes, restrained highlights. No realistic grime, gloss or fine texture.
4. **The game's sizes win.** A picture never changes a footprint or a connection point.
5. **Technology and land health are separate.** Advanced machines do not imply healthy land, and healthy land can hold old machines.

## Painted finish

![The engineer in the approved painted finish](../../art/concepts/m10-2026-11-12/previews/protagonist-finish.webp)

The engineer is the benchmark. The approved finish (called "I" in the [comparison](../../art/shaders/protagonist-builtins/band-softening.md)) uses five light levels with narrow, slightly soft edges between them, a warm fill light, a warm sun and restrained cast shadows. It stays the same at every graphics setting, including with shadows turned off.

- Start with one base tone and one shadow tone per material. Add another only where the shape needs it.
- Keep volume clear through perspective, overlapping forms and deliberate shadow shapes.
- Keep outlines, major folds, construction features and faces. Remove smooth realistic gradients, gloss, fabric grain, fine hair strands and tiny wrinkles.
- Keep painted contours restrained and consistent.
- Simplify every technology stage and every land health level by the same amount.
- The look comes from models, textures **and** the renderer's lighting and materials together. Changing only one of them will not reach it.

| Artwork                 | How the finish applies                                                                        |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| Characters              | Broad clothing and skin colours, simple folds and shadows, recognisable faces and silhouettes |
| Machines                | Clear panel and material shapes, simple shadow planes, readable openings and connections      |
| Ground and plants       | Grouped soil, rock, grass and foliage shapes with little texture detail                       |
| Water and glass         | A few deliberate reflection and transparency shapes that keep what is beneath visible         |
| Smoke and other effects | Compact stylised shapes with controlled opacity, movement and fading                          |
| Interface art           | Simple colour areas and consistent contours that stay readable when small                     |

**Where it is used now:** the engineer, ground, water and trees. Machines, vehicles and belts still use plain flat colours. Deposits have flat colours with the light and dark shading of their source models.

## Colours

Cream, navy and coral are the shared family. The interface has exact values. The world values were sampled from the [November recycler sheet](../../art/concepts/m10-2026-11-12/assets/recycler.png), so treat them as starting points and check them in the game's lighting.

| Role                       | Machines and world | Interface | Used for                                                   |
| -------------------------- | ------------------ | --------- | ---------------------------------------------------------- |
| Cream                      | `#f5d3a7`          | `#f1e1bd` | Main painted panels, primary text                          |
| Navy                       | `#1e394b`          | `#142c40` | Dark structure, openings, panel backgrounds                |
| Steel                      | `#617783`          | `#31495d` | Frames, metal parts, secondary surfaces                    |
| Coral                      | `#ea8054`          | `#f08a65` | The engineer, key accents, main buttons                    |
| Salvage brown              | `#b16c46`          | none      | Rust and recovered metal on early machines                 |
| Olive / leaf green         | `#787240`          | `#8fa653` | Growth, restoration, success                               |
| Cyan (advanced stage only) | `#8dfcfd`          | none      | Small status lights on stage 5 machines, never large areas |

The interface also uses highlight `#fff1cf`, shadow `#091d2c`, inset `#20394c`, muted text `#c1cdd3` and line `#627e90`. The [UI kit guide](ui-kit.md) owns those values and how they are combined.

- **Coral belongs to the engineer first.** Machines use it as an accent, never as the main body colour, so the player stays easy to find. Several five-stage sheets use a stronger orange (about `#f27130`). Use the coral above instead.
- **Rust needs contrast.** Damaged soil in the game is about `#b3824a`. Stage 1 machines are modelled first and can disappear into it, so give each one clear cream or steel areas and a dark base. Test the first finished machine on damaged soil before modelling the rest.
- **No pure black, pure white or strong glow.**

### Colours with a fixed meaning

These are in the game now. Keep the meaning when the art around them changes, and always pair the colour with a shape, symbol or word.

| Meaning                               | Colour                          |
| ------------------------------------- | ------------------------------- |
| Items going in                        | `#6de7d2` teal                  |
| Items coming out                      | `#ffbf68` amber                 |
| Water connection                      | `#85baff` blue                  |
| Belt moving / belt waiting            | `#9ee1ce` green / `#f4c46f` amber |
| Selected, or too far away to act on   | `#f4ce72` yellow                |
| Will be removed                       | `#e8574a` red                   |

Deposit tints: coal `#353831`, iron `#8a5a44`, copper `#b87346`, silica `#d3c094`, lithium `#d8d2c0`, tourmaline `#5fb8c4`. Finished deposits should keep each resource recognisably close to its tint and its inventory picture.

## Camera and scale

- The camera starts 12 m from the player, looking down at 45°. The player can tilt it between 20° and 75°, zoom from 6 m to 24 m and rotate it freely. Its field of view is 0.8 radians.
- Check every asset at 12 m and 24 m, from all four sides, and in both brown and green surroundings.
- Fine bolts, thin lines and small text disappear at normal distance. Make important parts thicker than they would really be.
- The construction grid uses 1 m squares and is invisible in play. Ground art must not show grid lines, seams or per-square colour changes.
- The game measures in metres. Babylon scenes are measured in centimetres. The engineer stands about 1.89 m tall.
- Collisions follow what the player sees, without a large invisible margin.

## Machines

![Five stages of the recycler, from rough salvage to advanced technology](../../art/concepts/recycler-upgrade-progression-v1/upgrade-overview.png)

_The approved recycler family. Use it as the model for how other machines progress._

### The five stages

Every machine belongs to one of five visual stages, agreed on 24 November 2026.

| Stage                       | Feeling                                                                   | Construction and materials                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 — Improvised salvage      | Crusty, barely working, built from whatever could be recovered            | Mismatched welded plates, crude repairs, exposed mechanisms, restrained rust and uneven paint. Rough, but it must look as if it could work       |
| 2 — Reinforced salvage      | The same machine made sturdier and more reliable                          | Braced frames, stronger joints, better fasteners, tidier cables and pipes, partial guards, fewer improvised repairs                              |
| 3 — Manufactured industrial | Purpose-built, dependable factory equipment                               | Standard parts, deliberate panel breaks, modular housings, painted steel, protected working parts, organised connections                         |
| 4 — Refined industrial      | Professionally engineered, clean and sleek, still heavy                   | Integrated housings, cleaner structure, recessed fasteners, enclosed cables and pipes, controlled safety markings, minimal wear                  |
| 5 — Advanced technology     | Ultra-modern, highly integrated, clearly sophisticated                    | Smooth cream and navy shells, precise joints, restrained coral accents, recessed channels, small cyan status lights. No excessive sci-fi glow    |

**Model stage 1 first.** Simon chose this on 23 December 2026. Every machine gets its improvised salvage look before any later stage is modelled, including machines that still need a concept. The later stages wait until the game has upgrades.

The stages are a design language, not a promise of five upgrade levels in the game. Machine upgrades do not exist yet. Existing machines keep their look until they are upgraded or replaced, so researching something never restyles the whole factory.

### Rules for machine families

- **One family, five versions.** Upgrades should read as improvements to one recognisable machine, not five designs or five recolours. The structure, protection, finish and cable routing improve while the working function stays visible.
- **Keep the working part.** Each machine keeps its distinctive outline and mechanism: the extractor's drill, the recycler's hopper, the fabricator's press, the turbine's blades. The extractor's central drill and four supports are its own, not a template.
- **Keep the contract.** Footprint, facing, item openings, pipe connections and the power terminal stay the same at every stage.
- **Solid and grounded.** Heavy machines need thick frames, real foundations and mechanisms that suit their work. Buildings never look like vehicles.
- **Light steampunk.** Early stages may show mechanical assemblies, bolted plates, practical gauges, copper or brass accents and working pipes. Avoid decorative gears, fantasy boilers and ornament. Later stages simplify or enclose those details.
- **Different jobs, different outlines.** Coal machines should look hot and dirty next to clean electric ones. Water tanks and air scrubbers must not be mistaken for each other.
- **Real logo only.** Use the [title logo](../../art/branding/title-logo-v1.png). The concept sheets show invented versions of it, so do not copy those.

### Known errors in the concept sheets

The printed footprint is wrong on the extractor, recycler, Medium Fabricator, laboratory, coal generator, grid battery, solar panel, greenhouse and air scrubber sheets. All say about 2 × 2 m. The [asset list](asset-list.md#machines-and-buildings) gives the real size and any other known error for each one.

## Connections and carried items

![Concept for power, item and water connections](../../art/concepts/m10-2026-11-12/previews/connections.webp)

- Item openings sit 0.55 m above the ground and pipe connections 0.25 m, on every machine. Reuse the same opening, pipe collar and power terminal parts everywhere, so the player learns them once.
- Power, items and water must be easy to tell apart by shape: a sagging cable, a flat belt, a round pipe.
- Belts stay low and walkable. Neighbouring pieces join without a visible gap or repeated end caps. Arrows and items stay visible above the housing.
- Belts use no power, so they carry no powered lights or panels.
- An item should look like its inventory picture whether it is in the bag, on a belt or on the ground.

## Deposits

![Concept for a scrap deposit](../../art/concepts/m10-2026-11-12/previews/scrap-deposit.webp)

_Proposed rules, waiting for review._

- Every resource has its own outline as well as its own colour: piled scrap, blocky coal, layered ore, crusted salt, upright crystals.
- Deposits are bigger, stronger in colour and more clustered than decorative rocks, so they are never mistaken for scenery.
- Some deposits stay sealed until the land recovers. A sealed one should look closed over, not just greyer, and should still hint at what is inside.

## The land and its recovery

![Concept for ground recovering from bare soil to grass](../../art/concepts/m10-2026-11-12/previews/terrain.webp)

Recovery should feel like the same place healing. Keep the shape of the land and its landmarks, and change what covers them.

| Land health | Ground and plants                                       | Water                                | Air                        |
| ----------- | ------------------------------------------------------- | ------------------------------------ | -------------------------- |
| Damaged     | Dusty, faded soil with lifeless plants                  | Murky green                          | Restrained pollution haze  |
| Recovering  | Small patches of first growth, then grass and shrubs    | Clearer, with more blue              | Thinner haze               |
| Healthy     | Established plants with plenty of low growth, and trees | Clear blue with simple reflections   | Clear                      |

- Change colour, plant cover, water and air **gradually**. Neighbouring areas with different health blend without a visible edge.
- Leave enough clear ground for walking, building and seeing machines, even at full health.
- Break up repetition with varied placement, rotation and uneven patches. Placement stays the same as health changes, so plants grow in place instead of moving.
- Small rocks, grass and shrubs are real, very simple 3D shapes: folded or wedge-shaped grass and chunky shrubs. The [terrain brief](../../art/concepts/terrain-water-scatter-2026-11-12/meshy-prompts.md) suggests 24–160 triangles for rocks, 12–140 for plants and 80–220 for bank pieces. Those budgets are proposals.
- Prefer suitable existing low-poly packs over generated models. The current plants and rocks come from the [KayKit forest pack](../../art/world/kaykit-forest-v1/README.md), the deposits from [KayKit Resource Bits](../../art/world/kaykit-resource-bits-v1/README.md), and [other packs](../../art/concepts/terrain-water-scatter-2026-11-12/existing-assets.md) are listed as alternatives.
- Lakes need shaped 3D banks and a basin. As water is used, the surface should drop and show damp slopes, stones and the lake floor. Water level and water clarity are separate. See the [water notes](../../art/concepts/terrain-water-scatter-2026-11-12/README.md#water-volume-and-shaped-banks).
- Comparison pictures may show healthy land beside advanced machines. That is only a layout, not a rule.

## The engineer

- **Who:** an adult woman with feminine features, a defined waist, practical proportions and chestnut hair in a compact ponytail.
- **Outfit:** a pale cream tank top. The top half of a coral jumpsuit is folded down over the hips, with its sleeves tied loosely at the front. Navy reinforced lower-leg panels and dark work boots. Worn but functional.
- **Hands:** empty at the start. The character carries no tools, backpack or equipment until the player makes them.
- **Identity:** later clothing and equipment must keep the same outline, ponytail and coral accent.

The tank top and lowered jumpsuit are agreed. The exact colours, hair and material details may still be refined.

### Character readability

- Combine a distinctive outline, the coral accent and clear light and dark areas. Keep machine and scenery accents quieter around the character.
- Use a compact ground shadow. Tall objects must let the player stay visible when walking behind them.
- Check the character against dusty soil, dark machines, dense plants and pale advanced buildings, at normal play size.

## Vehicles and tools

_Proposed rules, waiting for review. The sizes are the game's own._

- Vehicles follow the same five stages. The scrap buggy is stage 1: an open tub, roll cage, seat, cargo crate and four wheels, made from salvage.
- The buggy's body is 1.5 × 2.6 m and it parks in a 2 × 3 m space. Wheels must be separate parts so they can steer and spin. A visible driver needs a clear seat and an open side.
- Handheld tools should be oversized enough to read from above, and use the same cream, steel and coral family.
- The tracks that vehicles leave show packed, darker earth. They multiply the ground colour by `#8a7560`, so they never look painted on top.

## Effects and feedback

_Partly proposed, waiting for review: how machines show their state, and separate looks for rain, pollution and land health._

- Smoke, dust, rain and sparks are compact, stylised shapes that appear and fade quickly. They never hide the player, items or connections.
- Movement on a machine should show whether it is running, waiting or without power. Effects follow the machine's real state and never decide it.
- Rain, pollution and poor land health should each be recognisable without reading the interface. All three are only fog at the moment.
- Placement, selection and removal feedback must stay clear on both brown and green ground, using outlines and shapes as well as colour.

## Interface

The interface has its own finished kit, with cream and navy panels, coral accents and a slightly scrappy, hand-built edge.

- Build screens from the [UI kit](ui-kit.md). Do not draw one-off panels, buttons or colours.
- Item pictures follow the [sprite set](../../art/ui/sprites/v1/README.md): one object, clean painted shapes, a transparent background and no text. The finished machine pictures look like clean stage 3 machines, so they will not match the stage 1 models.
- Live values change without moving the layout around them.

## From concept to game

1. **Check** the existing concept, the placeholder in the game and the [spatial contract](../design/machinery-spatial-contract.md) before proposing anything.
2. **Compare** all five stages on one sheet, at the same scale, angle and footprint. Approve the family first.
3. **Detail** each stage that will be built on its own sheet: a three-quarter view, front, side, rear and top views, key parts and colours. Generated views disagree with each other, so settle the differences before modelling.
4. **Model** in Blender. Block out the footprint, openings and connections from the contract first, then add shape.
5. **Check in the game** at 12 m and 24 m, from every side, in damaged and healthy land.
6. **Record** it. Keep the approved sheets and a short note about what was decided together under `art/concepts/`, and keep earlier references. Update the [asset list](asset-list.md).

### Preparing a model

- Keep the editable source and its licence separate from the exported game file, and never overwrite the source.
- Check units, the pivot on the ground, facing, materials, transparency and normals before adding it to the game.
- Give moving parts their own pivots, but keep everything else as one mesh with one material. Buildings are drawn in large groups, and each extra mesh or material on a machine is repeated for every group on the map.
- Keep texture layouts clean and hand-editable. Choose texture size from what is visible at 12 m.
- Do not ship preview images, alternate texture formats or project files.

## Open questions

These need a decision before the art that depends on them can be finished.

| Question                                         | Current position                                                                                                                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| How dark is night, and what does the sky show?   | Not designed. The game has a day and night clock, but light and sky never change.                                                                    |
| What makes each region look different?           | Not designed. Regions currently differ only in land shape and deposits.                                                                              |
| Which heading typeface should ship with the game? | Not chosen. Headings use fonts already on the player's computer.                                                                                     |
| How many triangles may a machine have?           | No limit agreed. Measure with the first finished machine placed thousands of times.                                                                  |
