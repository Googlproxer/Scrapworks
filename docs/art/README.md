# Scrapworks art: start here

This is the starting page for every art question. Find what you need in the table, then follow the link.

| I want to know…                                                   | Go to                                                                                                                      |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| How something should look: finish, colours, machine stages, world | [Art bible](art-bible.md)                                                                                                  |
| What art exists, what is a placeholder and what is still to make  | [Asset list](asset-list.md)                                                                                                |
| What is being worked on now                                       | [Trello board](https://trello.com/b/qJQ2qwjc/scrapworks), Art assets list                                                  |
| The concept picture or model sheet for one asset                  | Its row in the [asset list](asset-list.md)                                                                                 |
| The exact size, item openings and pipe connections of a building  | [Machinery spatial contract](../design/machinery-spatial-contract.md)                                                      |
| How to build or restyle a screen, panel or button                 | [UI kit guide](ui-kit.md), then [UI integration](ui-runtime.md)                                                            |
| How the painted look is made in the renderer                      | [Stylised rendering and quality](../plans/stylized-rendering-and-quality.md)                                               |
| Where the Blender files, source images, prompts and licences are  | [Art resources](../../art/README.md)                                                                                       |
| Who must be credited                                              | [Asset credits shipped with the game](../../public/attributions.html)                                                      |
| Why an early asset was kept or replaced                           | [Runtime asset decisions](runtime-asset-decisions.md), an audit from November 2026                                         |

## When references disagree

Concept pictures were generated at different times and do not always match each other or the game. Use the highest one in this list:

1. **[Machinery spatial contract](../design/machinery-spatial-contract.md)** for every size, item opening, pipe connection and power terminal. No picture overrides it.
2. **The [art bible](art-bible.md)** for finish, colour and design rules.
3. **The [protagonist's approved finish](../../art/shaders/protagonist-builtins/band-softening.md)** as the benchmark for how painted surfaces look in the game.
4. **The [UI kit](ui-kit.md)** for anything in the interface.
5. **The five-stage model sheets**, linked from the [asset list](asset-list.md), for the shape and character of a machine.
6. **The [November concept set](../../art/concepts/m10-2026-11-12/README.md)** for the world, deposits, connections, props and overall colour.
7. **The [terrain, water and scatter boards](../../art/concepts/terrain-water-scatter-2026-11-12/README.md)** for ground, plants and lake banks.

The older [world progression](../../art/world/world-progression-v2.png) and [recycler generations](../../art/machinery/recycler-generations-v2.png) pictures are kept as history only. They use heavier shading, four stages and a different character.

## Adding or finishing an asset

1. When a new item, building, vehicle or effect is agreed, add its row to the [asset list](asset-list.md) and a card to the Art assets list in Trello.
2. Get the design approved before modelling. The [art bible](art-bible.md#from-concept-to-game) describes the steps.
3. Keep the source file, references, prompts and licence together under [art/](../../art/README.md).
4. In the pull request that puts the asset in the game, change its row in the asset list. The card moves to In review, then to Done when it merges.

Trello shows progress. The asset list shows what is in the game and where its references are.

Mark commits that only change documentation or concept art with `[skip ci]`. Do not use it for commits that change code, builds or tests.
