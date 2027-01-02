# Exploration and regional goals

**Status:** Agreed direction, 24 December 2026. [The first restoration](../plans/first-restoration.md) and the [second](progression-expansion.md#heated-greenhouse) and [third](progression-expansion.md#glasshouse) greenhouse tiers are built. All numbers are provisional playtest values.  
**Related:** [Progression expansion](progression-expansion.md) · [World architecture and environmental restoration](world-architecture-and-environmental-restoration.md) · [Restoration catalogue](restoration-catalogue.md) · [Standalone world authoring](standalone-world-authoring.md) · [HUD layout](hud-layout.md)

## Intent

Players should want to leave the start zone because of what they see and need, not because a tutorial told them to. The first restoration should impress them. Continuing the same way should then look absurd, which sends them out to find the resources for better technology.

The guide and goals sit on top of that as an optional layer. A player who knows the genre can switch them off and still know what to try next.

### What Simon decided

- Goals work as an initial guide to a region, then leave the game open-ended. They never railroad the player.
- Players can choose a goal of their own.
- Players can opt out of every tutorial. The map and the progression must then push them outwards by themselves.
- The design must adapt to new maps and to possible procedural maps.
- The first greenhouse stays achievable from scrap alone, in the start zone. It should wow the player. Going further without new resources should take a ridiculous number of greenhouses.
- The first greenhouse reaches a little further than today, and the land around it is richer: more trees, some flowers, a stark green spot surrounded by brown.
- Release Basin can be redesigned to suit this, and Terrain Lab can gain tools that make authoring easier.
- Changes to colour and sky on restored land come later.

### What would make this a failure

- A player with the guide off doesn't know what to do after the first greenhouse.
- The best plan is to carpet the start zone with basic greenhouses.
- A new map needs hand-written goals before it is playable.

## Where the game stands today

Measured on 24 December 2026.

- With the regional catalogue, all but two technologies can be paid for with starting scrap alone. Electric smelting and Heated greenhouses need another region, for the copper in their Survey kits.
- Silica, lithium salt and tourmaline are not used by any recipe.
- The guide leads to the first greenhouse, then shows "Restore land around your factory" permanently. Hiding it is not remembered between sessions.
- There is no in-game map or compass, and deposits are about 2 m across.
- Maps contain deposits, water, terrain and a spawn point. They hold no regions.
- When this was written, about half the land within 130 m of the Release Basin spawn counted as rocky highland, where unpainted ground grows no trees. Since January 2027 highland depends on slope and height above nearby land, and none of it does.

## Approaches considered

### How to pull players outwards

| Approach | Trade-off |
| --- | --- |
| Make the first greenhouse need copper | Strongest pull, but delays the first restoration. Rejected by Simon. |
| **Greenhouse tiers that need new resources (chosen)** | The first restoration comes early, and the wall appears right after it. Needs new technologies and recipes. |
| Let the starting scrap run out | Punishes slow players and conflicts with the generous-deposit rule. |

### How maps get regions

| Approach | Trade-off |
| --- | --- |
| Paint regions and write goals for each map | Most control, but every map needs the work and procedural maps cannot have it. |
| **Work regions out from the map, with optional overrides (chosen)** | Works on any map. Default names are plain. |
| No regions, one global goal list | Simplest, but gives no sense of place and no local progress. |

## The first restoration

### Reach and speed

| | Before | Now |
| --- | --- | --- |
| Reach | 12 m | 16 m |
| Restoration work | 40 points/s | 70 points/s |
| Time to fully restore the circle | 4 min 21 s | 4 min 40 s |
| Land restored | about 450 m² | about 800 m² |

The times come from running the landscape health rules for one always-supplied greenhouse on open, flat land. Raising the reach without raising the work would take 7 min 47 s. Power, water and the scrap-only construction cost stay the same.

### A garden, not just healthy land

Restoration already works from the greenhouse outwards. The plants should make that visible as a wave of growth.

- Every greenhouse creates a **garden** over the land it can reach. A garden grows many more trees than ordinary land, plus flowers.
- Grass and flowers follow the wave outwards. Trees start growing earlier than elsewhere, so the grove is well under way when the circle finishes.
- A garden overrides the rule that rocky highland grows no trees. Water, steep ground, buildings, painted meadows and tree corridors stay clear, and so does a walkable ring around the greenhouse.
- The game saves the garden's position and reach, so it remains after the greenhouse is removed. Pollution makes the plants retreat as it does now.
- The painted ground is fully green in a garden at full health. Other restored land keeps some bare soil in its pattern.
- Land outside the garden stays brown except for the existing thin rim of natural growth. That contrast is the point.

Garden trees are solid like other grown trees. Growth must keep the existing rule that a tree waits until nobody is standing in it.

### Later: colour and sky

Standing on restored land could raise colour saturation and clear the sky towards blue, blending smoothly as the player crosses the edge. It would read the land health around the player, so it works on any map. This is separate later work.

## The wall and the way past it

Better greenhouses need resources from further out. The table estimates how many greenhouses cover the 50,000 m² of land within 130 m of the Release Basin spawn, using an ideal overlapping layout.

| Tier | Reach | Needs | Greenhouses to cover the start zone |
| --- | --- | --- | --- |
| Basic | 16 m | Scrap only | about 75 |
| Second: [Heated greenhouse](progression-expansion.md#heated-greenhouse) (built) | 24 m | Copper, and the coal used to smelt it early on | about 33 |
| Third: [Glasshouse](progression-expansion.md#glasshouse) (built) | 36 m | Glass made from silica | about 15 |

- The second tier uses the existing chain: Coal power, then Ore smelting, then copper coils. Its research needs Survey kits, which also need copper.
- The third tier needs glass, smelted from silica, and its research needs Ecology kits. Silica deposits open at 50% land health, so basic greenhouses unlock the material for better ones.
- Higher tiers also restore faster, so a larger circle does not take much longer.
- Tiers depend on resources and never on a named place or distance.
- These tiers replace the 20 m greenhouse range upgrade in the earlier tier 2 reach tools proposal. The proposed tier 4 restoration hub, at about 40 m, would need a longer reach or a different role.
- Removing a greenhouse still returns it, and restored land stays restored. Players can move a few greenhouses around instead of building 75. That stays allowed because it is tedious in its own way.

Lithium salt and tourmaline need uses of their own. That belongs with the Nursery, Ecology and Expedition kit work. A map should not include a resource that nothing uses.

## Direction without a guide

These signals are part of the world and stay on when the guide is off.

- **Land health of the region.** When a greenhouse first finishes its circle, one notification says the spot is restored and gives the region's land health. The Field Kit shows the same figure as a bar beside "Where you stand". The first time, that bar has barely moved.
- **Research names what is missing.** A technology that needs an undiscovered resource shows its icon and "Needs copper ore, not found yet". Better greenhouses are visible in the tree from the start.
- **Landmarks.** Each resource has a surrounding feature that is recognisable from a distance, such as stained rock for copper or a white flat for lithium salt. Landmarks come from the deposit's resource, so procedural maps get them too.
- **Field notes.** Coming near a deposit or lake records it. The Field Kit lists what the player has found by region, with land health, deposits and the distance to the nearest known water. It lists facts and never a next task.

## Regions

The game works regions out when a map loads:

1. Everything close to the spawn, about 130 m, is the start zone.
2. Remaining deposits within about 120 m of each other form one region.
3. A region is named after its main resource, such as "Copper field".
4. A map can override a region's name or edges. Overrides are optional.

On Release Basin this gives seven regions: the start zone, coal, copper, iron, lithium salt, silica and tourmaline. The result must be the same every time for the same map, because saves refer to regions. Region health is weighted by land area and includes untouched land, as the [world architecture guide](world-architecture-and-environmental-restoration.md#8-regional-progression-and-objectives) requires.

A region is **established** when its main resource is first extracted. The start zone is established when its first greenhouse circle finishes. This is recorded in the field notes whether or not the guide is on, gives no reward, and is what "complete a regional goal" means in the finish line for the core game.

## The optional guide

- New Game asks whether to show the guide. The player can change it at any time from the pause menu, and the choice is remembered.
- Off removes every tutorial step, including the opening ones. The Field Manual stays available as a reference.
- On keeps the current opening guide up to the first greenhouse. After that it offers a few general hints for a newly found region, chosen by what the region lacks: power, water or healthy land.
- Hints check results rather than methods. Pipes, canisters and trains all count as bringing water. Hints can be done in any order or dismissed, and they never unlock anything.
- Once a region is established, its hints stop.

## Pinned goals

Players can pin one goal at a time, with or without the guide:

- a technology to research
- a land health level for a region
- an amount of an item to stockpile

The pin uses the objective card's place on screen and shows a progress bar. While a goal is pinned, guide hints stay in the Field Manual. With no pin and no guide, the card is absent. The game never suggests a goal to pin.

## Map rules

Hand-made and procedural maps are checked against the same rules. Distances are starting values to tune.

| Rule | Starting value |
| --- | --- |
| The start zone has scrap, water and level building space | All within 130 m of the spawn |
| The start zone has a good site for the first garden | One 16 m circle of dry, gentle ground within 60 m of water |
| A different resource is a short trip away | Within 250 m of the spawn |
| Every resource the second tier needs comes before silica | Nearer to the spawn by walking route |
| Each region has a clue to another | At least one other landmark visible from it |
| Sealed deposits can be restored with the tools available by then | Water within pipe range, or canisters available |
| Every resource on the map is used by something | No unused resources |
| Regions can be reached on foot and by buggy | A connected route from the spawn |

Highland depends on slope and on height above the average of the land within 64 m, so habitat does not depend on how high a map happens to sit. Ground about 5.6 m above its surroundings is highland, less on a slope, and so is anything steeper than about 32°. Authors can paint forests onto it.

## Terrain Lab tools

The authoring tool already sculpts terrain, sets water levels, paints trees and places the spawn and deposits. These additions support the map rules, and are described in Terrain Lab's [authoring guide](https://github.com/Googlproxer/Terrain-Lab/blob/main/docs/authoring-guide.md):

1. **Map check:** a live list of the rules above, showing pass or fail and marking the problem on the map.
2. **Distance view:** walking distance and buggy time from the spawn.
3. **Region view:** the regions the game will work out, with their names. Overrides are left until the game has regions.
4. **Ground view:** level building space, highland, and distance to water.
5. **Garden preview:** a greenhouse circle to drag around, showing how it would look when restored.

The rules live in Terrain Lab's `lib/game-rules.ts`. The game does not read that file. Instead, `npm run check:game` in Terrain Lab compares it with a Scrapworks checkout, so run it after changing resources, greenhouses, movement, tree placement or habitat here.

## Release Basin

The layout was updated in January 2027, and the map check in Terrain Lab passes every rule except "Every resource has a use", because nothing uses lithium salt or tourmaline yet.

- Cinder Pond gives the silica field water within 200 m.
- A third scrap deposit stands beside the spawn, and small scrap outposts stand near iron, copper and silica.
- Coal has three deposits near the start and two more by Lowmere Lake.
- Both lithium salt deposits stay far from water on purpose, so opening them needs hauled or piped water.
- Painted forests, meadows and thinned paths show once the land is restored. The paths link the regions.

Landmarks are not placed yet. Numbers still need a playtest. Moving a deposit, or changing a quantity, the terrain or the water, needs a new game.

## Suggested order

Each step is its own piece of work and pull request.

1. **First restoration:** the larger reach and gardens. This can be judged on the current map.
2. **Second greenhouse tier**, using copper (built).
3. **Discovery:** regions, field notes, region health and "not found yet" in research.
4. **Terrain Lab tools:** the map check and views (built).
5. **Release Basin redesign** (layout built; landmarks to follow).
6. **Third greenhouse tier**, using silica and glass (built).
7. **Optional guide and pinned goals**, once the parts they describe exist.
8. **Colour and sky** on restored land.

## Left to the builder

- How garden plants are placed, within the current drawing budget.
- The exact discovery distance and the wording of notes.
- Where the shared map rules live.

New controls and panels use the [UI kit](../art/ui-kit.md) and follow the [layout stability rules](hud-layout.md#layout-stability). New items, buildings and plants add their rows to the [asset list](../art/asset-list.md). Tests stay focused, with no full playthroughs in CI.

## To check in playtests

- Whether 16 m feels big enough, and whether about 75 greenhouses still feels ridiculous.
- Whether players with the guide off find copper without help.
- Whether the heated greenhouse feels worth the trip for copper.
- Whether the Glasshouse feels worth its Ecology kits, and whether 36 m leaves enough reason to place them carefully.
- Whether solid garden trees get in the way of building near the first greenhouse.
