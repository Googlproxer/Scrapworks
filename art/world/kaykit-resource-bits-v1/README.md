# KayKit resource deposits

Integrated 2 January 2027 from the user-supplied KayKit Resource Bits 1.0 FREE archive. Created by Kay Lousberg; the exact supplied [CC0 notice](source/License.txt) is retained. [Creator page](https://kaylousberg.itch.io/resource-bits).

Every resource deposit in the game is built from five of the pack's models. The [source folder](source/) keeps those models and the shared texture unchanged. The whole archive is not in the repository; [provenance.json](provenance.json) records its checksum, each source checksum and the triangle counts.

| Source | Triangles | Used for |
| --- | --- | --- |
| Parts Pile Large | 2,736 | Scrap |
| Stone Chunks Large | 1,578 | Coal, and the dried ground over a sealed deposit |
| Stone Chunks Small | 554 | Iron ore, silica, and the rock under copper ore and tourmaline |
| Copper Nuggets | 360 | Copper ore, lithium salt, and the resource showing through a sealed deposit |
| Copper Nugget Large | 100 | Tourmaline crystals, stretched upright |

## From source to game

The [preparation tool](../../../tools/art/prepare-kaykit-deposits.ts) writes [runtime/models.ts](runtime/models.ts). It centres each model on the ground, converts it to Babylon's left-handed axes and rounds it to millimetres. It keeps only the brightness of the pack's texture at each vertex, so the game needs no texture file and can colour the same stones as coal or silica. It also numbers the loose pieces, so each gear in the scrap pile can have its own colour.

[deposit-shapes.ts](../../../src/game/views/deposit-shapes.ts) arranges, scales and colours the models for each resource. Change a deposit's look there; the tool only needs to run again for a new source model:

```sh
node tools/art/prepare-kaykit-deposits.ts
```

Each deposit spreads up to 85 cm from its centre, a little over the one-metre cell that extractors claim. Only the middle 50 cm blocks movement, as set in [deposit-collision.ts](../../../src/content/deposit-collision.ts). A test checks that the shapes and the collision agree.
