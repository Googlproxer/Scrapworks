# Placeholder item pictures

There are none at the moment: every item has a picture in the [finished set](../v1/README.md).

Most new items simply show an empty tile until their picture is made. Draw a 128 × 128 SVG here, named by item ID, only when players would otherwise confuse two items, such as an empty and a full canister. Use the colours of the [UI kit](../../../../docs/art/ui-kit.md).

The [preparer](../../../../tools/art/prepare-ui-kit.ts) turns each SVG here into the 128 px WebP picture the game loads from `public/assets/ui/items/`, on every build. Delete a placeholder when the finished set gains its item; the preparer refuses two sources for one picture. The first seven, drawn in December 2026, are in [commit 9930117](https://github.com/Googlproxer/Scrapworks/tree/9930117/art/ui/sprites/placeholders).
