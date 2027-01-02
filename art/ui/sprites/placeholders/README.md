# Placeholder item pictures

Hand-drawn stand-ins for items whose finished picture does not exist yet. Most new items simply show an empty tile until then. Canisters cannot, because a player has to tell a full one from an empty one at a glance. The parts of an Ecology kit travel together on belts and in the bag, so they have one each too, and so does glass, which leaves the same smelters as ceramic.

| Picture | Shown for |
| --- | --- |
| [canister.svg](canister.svg) | Empty canister |
| [water-canister.svg](water-canister.svg) | Water canister |
| [ceramic.svg](ceramic.svg) | Ceramic |
| [glass.svg](glass.svg) | Glass |
| [planter.svg](planter.svg) | Planter |
| [seedling-tray.svg](seedling-tray.svg) | Seedling tray |
| [ecology-kit.svg](ecology-kit.svg) | Ecology research kit |

The [preparer](../../../../tools/art/prepare-ui-kit.ts) turns each SVG here into the 128 px WebP picture the game loads from `public/assets/ui/items/`, on every build. Drawn for this repository on 25 and 27 December 2026, with the colours of the [UI kit](../../../../docs/art/ui-kit.md). Delete a placeholder when the [finished set](../v1/README.md) gains its item; the preparer refuses two sources for one picture.
