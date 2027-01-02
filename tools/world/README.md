# Authored world compilation

## Terrain Lab basin and ecology

The active Game scene compiles the 1,024 m Terrain Lab basin into a version 2 world. The [Basin roadmap](../../docs/design/world-architecture-and-environmental-restoration.md) describes its separate 1 m construction grid, 2 m terrain and 4 m environmental samples. Keep the existing elevation and authored water runs authoritative. [Land suitability](../../src/core/land-ecology.ts) gives dry edges touching water shoreline priority, counts remaining ground as highland when it is steeper than about 32° or stands about 5.6 m above the average of the land within 64 m (a rock factor of at least 0.35 at the sample's centre), and treats other dry ground as valley. Each dry edge can link two neighbouring samples or contribute length to a bank. Check both sides of a chunk boundary when moving a shore.

Paint tree density with the **Trees** brushes in Terrain Lab's authoring tool (`npm run dev` in that repository). Its Scrapworks layout carries the painted tiles, and the importer below saves them as `metadata.treeAreas` on the world settings node. [`tree-areas.ts`](../../src/core/tree-areas.ts) describes the format. Fully restored ground then grows:

| Area | Trees per 100 m² | Where |
| --- | --- | --- |
| Unpainted | About 0.5 in valleys, fewer on shorelines, none on rocky highlands | The game's own scattering |
| Dense forest | About 6 to 8 | Any painted ground, highlands included |
| Thinned path | About 0.25, and half that on shorelines | Any painted ground, highlands included |
| Meadow | None | Any painted ground |

Water and ground steeper than about 20° stay bare whatever is painted. The runs cover the 2 m terrain tiles from the south-west corner. A layout replaces the scene's painted areas, a layout saved before the tree brushes keeps them, and a terrain import of another size removes them. The compiled world carries them as `trees.areas`, which the renderer and the simulation both read. They stay outside the map fingerprint, so repainting keeps existing saves valid.

To author tree corridors, set `metadata.treeCorridorsCm` on the [Game world settings node](../../assets/game.scene/nodes/terrain-lab-world.json) in the Babylon Editor. Keep this property beside `metadata.scrapworks` and keep the node ID equal to the world ID. Each entry is a polyline with at least two finite world-space `[x, z]` points in centimetres. Export converts them to metres as `trees.corridors` in the compiled world, outside the map fingerprint.

Tree crowns leave at least 2 m on each side of a corridor centreline. Corridors reserve no construction cells. Check authored routes from the walking camera and Free Cam after export.

Use `node tools/scenes/check-export.ts --build` after the production build. Compare `public/scene/worlds/game.json` before and after a presentation edit. Changes to painted areas and corridors appear only under `trees`. Habitat changes require no new gameplay fields in the authored world.

## Legacy version 1 physics fixture

`compile.ts` reads saved Editor JSON and publishes a versioned `WorldDefinition` through the staged scene exporter. It does not instantiate Babylon or execute attached scripts. A malformed definition stops export before publication and the previous scenes, generated script registry and `worlds/game.json` stay available together.

The legacy physics fixture uses world, spawn, and resource markers alongside six physics test markers. Edit their transforms and `metadata.scrapworks` fields in the Editor's saved source:

| Marker kind | Required metadata | Transform meaning |
| --- | --- | --- |
| `WorldSettings` | `version: 1`, stable `id`, `columns`, `rows`, `cellSizeCm`, `terrainId` | Minimum X/Z grid corner, ground elevation zero, no final rotation. |
| `PlayerSpawn` | `version: 1`, stable `id` | Player ground position. |
| `Deposit` | `version: 1`, stable `id`, `resource` (one of the [resource IDs](../../src/contracts/world.ts): `scrap`, `coal`, `iron-ore`, `copper-ore`, `silica`, `lithium-salt`, `tourmaline`), positive `quantity`, `footprint: {width, depth}` | Centre of the footprint's minimum X/Z cell; yaw in quarter turns. |
| `Blocker` | `version: 1`, stable `id`, `footprint: {width, depth}` | Same footprint anchor and rotation convention. |
| `PhysicsBody` | `version: 1`, stable `id`, `collision`, `motion: "dynamic"` or `"kinematic"`, positive `mass` in kg | Body centre in centimetres, including elevation; quarter-turn yaw. No grid footprint. |

Exactly one settings marker and one spawn are required. IDs must be unique; positions must be finite and inside the world; entity anchors must be cell-centred; footprints must fit without overlap. Parent translation and quarter-turn yaw compose before centimetres become metres. Marker hierarchies require unit scale and zero pitch/roll; unsupported transforms, missing parents and cycles fail explicitly. Visual geometry and mesh bounds never determine occupancy.

Movement collision is separate from placement occupancy. `Deposit` and `Blocker` metadata may include `collision: {shape: "box", width: 150, height: 150, depth: 150}` or `collision: {shape: "cylinder", radius: 25, height: 170}`. All marker dimensions are centimetres; export converts them to metres. Shapes stand on the ground at the footprint centre and rotate with its quarter-turn yaw. Dimensions must be finite and positive, and horizontal bounds must fit inside the reserved footprint. Omitted collision metadata uses a box covering the full footprint, 1.2 m tall, matching the developer test building. Deposits are the exception: they block the shape in [deposit-collision.ts](../../src/content/deposit-collision.ts), which fits their models. The 25 cm × 170 cm cylinder that the layout importer writes for them is no longer read, and stays only because it is part of the map's identity, so removing it would end every save.

The current blocker uses a 150 cm box; deposits use a 50 cm radius, 60 cm tall cylinder. Rapier 0.21.0 resolves movement with a 0.35 m radius, 1.7 m tall player capsule and its maintained character controller. The 2 mm contact margin is separate from the radius. An infinite ground plane avoids box-floor shape-cast noise; static walls enforce map limits and water remains blocked. Placement still reserves whole cells. Depleted deposits release their native collider. The former custom overlap/sweep solver has been removed; `world-collision.ts` now only converts authored primitive descriptions.

### Play the Rapier test

Run `yarn dev`, open **Play Game!**, and walk into the brown crate ahead of the player. Crates and the cylinder have different masses, the raised box falls onto a stack, and the blue kinematic block moves back and forth. WASD/left stick and sprint retain their normal controls. Enable **Debug drawings → Show debug drawings → collision** to see bounds following the full 3D poses. Menu pause suspends gameplay and physics together. Main Menu retains the current world; renderer Retry retains a healthy worker. Reload or worker-failure Retry starts from the authored layout.

The six `physics-*.json` markers under `assets/game.scene/nodes/` are the test layout, not a second scene or alternate simulation. Body collision dimensions use the same centimetre convention as static markers. Kinematic markers may declare `travel: {axis: "x", distance: 400, periodTicks: 160}`; distance is centimetres and the round trip takes 160 gameplay ticks (8 seconds). The arithmetic triangle wave is driven by the existing tick, including after capture/rebuild. Initial shapes and their full travel must fit inside the world. Runtime mesh geometry is presentation only.

### Physics ownership and continuation

`Simulation` owns one `WorldPhysics` instance in its existing dedicated worker. Rapier's compat package embeds the WASM payload and is pinned exactly; it adds no CDN fetch, secondary worker, cross-origin-isolation requirement, ticker, or Babylon dependency to simulation. Module initialization is asynchronous, so the worker installs its native message listener before dynamically loading the runtime. Initialization failures reach the normal native worker error/Retry boundary. After readiness, requests and fixed steps remain synchronous and ordered.

Each 50 ms gameplay step performs three 1/60 s physics substeps. Gameplay commands are still applied once per owning tick, and host catch-up/in-flight work still share five credits. Physical ECS components own stable IDs and definitions; native bodies are reconciled at structural boundaries. Ground-item churn does not rebuild collision. Active bodies and the previous active set supply changed poses, including a body's final sleeping pose.

Authored movers use native velocity-based kinematics, targeting the next point of their tick-driven path each substep. Rapier's character controller applies platform friction to nearby side contacts too, so the worker adapter uses native contact normals to limit carrying to walkable support. Side contacts can push when the surface reaches the capsule, but cannot pull the player back or carry them sideways. Support motion enters the character's requested movement once, maintaining the controller's contact margin. The adapter exposes only the applicable normal velocity during the synchronous character query and restores full native velocities before stepping dynamics. Rapier still owns contact geometry, shape casts, sliding and dynamic-body impulses; there is no renderer collision authority or replacement solver.

Presentation keeps its eight-number entity rows and adds a separate transferred six-number slot/generation/quaternion stream only for changed physical bodies. Native handles never enter presentation. Babylon interpolates completed positions and quaternions and owns meshes, materials and debug attachments. Missing publications, resynchronization and renderer replacement use the full current view. The production graph check rejects Rapier and physics authority in the main graph.

World captures hold format-4 physics state: engine and version, the player's capsule position and vertical velocity, and the linear and angular velocity of every body and vehicle in motion. Poses come from the entities, and loading builds all colliders again from the authored map and the buildings, in a separate candidate before replacing a live world. IDs of authored static entities (`solid:entity:`) stay separate from generated terrain IDs (`solid:terrain:`). Format 3, the engine's own bytes with stable IDs in native iteration order, is read once and converted; it is tied to the pinned engine version. Earlier formats are rejected. Edited test initial conditions use the explicit `tools/testing/rebuild-physics.ts` helper, never a production compatibility fallback.

`node tests/acceptance/rapier-browser.ts http://localhost:4200` checks actual worker-backed keyboard pushing, falling/stacked bodies, the moving block, drawings, pause/resume and AXE. A second browser fixture changes only the spawn to stand beside the authored blue mover, checks an idle player through its round trip, and then walks away. Results and screenshots are ignored under `tmp/rapier-browser/`. Node tests cover 1,000-step contact/rotation continuation through a save within a centimetre, all four mover sides at contact and within the predictive margin, pushing without pulling on reversal, walking away, supported riding/walking off, unchanged native mover/dynamic-body interactions with side contact, capture continuation beside/on a mover, sleeping deltas, corrupt packets/captures, physical lifecycle reconciliation and repeated disposal. This fixture is not a new 100,000-body performance qualification.

Validation on 2 November 2026: 335 Angular/Babylon tests, 91 game/session tests and 63 tooling tests passed, plus focused interpolation checks, live physics/turning/debug/AXE probes and built production worker/base-path/CSP/Retry/teardown acceptance. The side-contact follow-up rechecked game/session tests, strict types, source boundaries, lint, production build/worker separation/export copies and the extended Rapier browser probe. The recorded route-budget warning is also reproducible from committed source with the installed dependencies: that comparison is 4,388,358 bytes before these changes versus approximately 4,394,381 after (about 6 kB / 0.14% added to the main route). Rapier itself stays in the lazy worker runtime, approximately 4.41 MB raw / 1.22 MB estimated transfer including embedded WASM. Existing bundle limits were retained. These are bundle and functional checks, not physics throughput measurements.

The WorldSettings node defines the finite bounds, a 200 cm shoreline lattice and the default surface elevation. Optional `elevationSpacingCm` selects a 100, 200 or 400 cm height lattice. TerrainRelief adds or subtracts a smooth elliptical elevation change using its Y position and `radiusCm`. TerrainPad levels the interior of a rectangular work area at the node’s Y elevation and blends its outer edges. WaterOutline provides a polygon via `outlineCm` and a level surface via its node Y. Set `basinDepthCm` to shape the depression from that shoreline. The bake rounds the outline and grades the bank across the waterline. The renderer extends the level surface one tile beneath the bank so the terrain defines the visible edge. Basin carving requires an elevation lattice at least as fine as the shoreline lattice. The bake emits shared vertices in 64 m chunks and horizontal shoreline runs under stable water IDs. Spawn and deposit markers use ground-relative Y offsets. World views use metres with X east, Z north and Y up. Inspect the runtime view after editing terrain markers.

Place deposit markers on existing dry ground with a grade of 10° or less across the full footprint and a 1 m margin. The exporter reports the marker ID if the ground is unsuitable. Deposit markers sample the completed heightfield at their construction-grid centre and leave the heightfield intact.

`GameSession` advances the plain simulation at 20 Hz, limits catch-up to five steps per rendered frame and clears timing/input on suspension. Walk speed is 1.5 m/s, sprint 3 m/s, player collision radius 0.35 m, and placement reach 3 m from the player's position to the anchor-cell centre. The test building is two cells by one, rotated in quarter turns. Its free availability exists only in an explicit developer fixture session; normal worlds start without inventory, equipment, research or buildings.

Character presentation turns by the shortest angle at 900 degrees per second, taking 0.1 s for a quarter turn and 0.2 s for a reversal. This rate applies while moving and after releasing a movement tap; animation blending and pause behavior remain independent.

Run `yarn test:world` for marker compilation, transform validation and world-export verification. `yarn test:export` also verifies that invalid authored marker data retains the previously published scene and world files. `yarn test:tools` runs both groups with the other tooling tests. Production movement, pause, placement, ECS and session assertions are owned by the [game test suites](../../tests/README.md) and run through `yarn test:game`. Gameplay saves and manual/factory progression are separate milestones.

## Import a LibreTerrain landscape

Use the offline importer to install a terrain source and its gameplay layout in a saved Game scene. Run it against the checkout where you want to preview or author that map. The standard scene export publishes the selected scene's single `worlds/game.json`.

1. In LibreTerrain, mark the **final terrain height** and each lake's **mask** for **PNG 16** export. Build to one untiled folder and keep `build.json` beside the images. Use one vertex per 2 m and include the far edge. A 256 m square uses **129 × 129 samples** and becomes **128 × 128 gameplay tiles**.
2. Save an import profile beside the LibreTerrain project. Read `node` and `port` from the selected entries in `build.json`. Set a stable `id` and the authored surface `levelM` for each lake. Use `"lakes": []` for dry terrain. The fixed `heightOffsetM` applies to both ground and water, preserving slopes and depths across rebakes. Gameplay elevations must fit within 0–80 m. Paths in `manifest` and `sceneMarkers` are relative to the profile.

   ```json
   {
     "version": 1,
     "manifest": "fernwater-2m/build.json",
     "height": { "node": "n_0023", "port": "height" },
     "heightOffsetM": 4,
     "lakes": [{ "id": "fernwater-lake", "node": "n_0023", "port": "sea", "levelM": 4.8 }],
     "sceneMarkers": "fernwater-scrapworks/nodes"
   }
   ```

3. From your Scrapworks checkout, run the importer against the Game scene. Add `--dry-run` to validate the terrain and layout before applying them.

   ```powershell
   node tools/world/import-terrain.ts --profile "L:/Angular/terrain lab/libreterrain/Fernwater Basin import.json" --scene assets/game.scene
   ```

   `yarn world:import-terrain` accepts the same arguments. The importer writes the terrain, updates `WorldSettings` to the imported dimensions and 2 m spacing, and installs the profile's gameplay markers when switching maps. It removes the prior map's gameplay and terrain markers from the selected scene and preserves presentation assets. When the world ID matches the selected scene, rebaking keeps the scene's saved gameplay placements, tree corridors and painted tree areas.

   Interactive terminals show green status labels, yellow warnings and red errors. Set `NO_COLOR=1` for plain-text output.

4. Start `yarn dev`, or let an existing dev session pick up the saved scene files. Start a new game on the selected map. When choosing the replacement for release, commit the terrain source and matching Game scene markers together. The changed map fingerprint requires a new save when switching maps.

### Prepare a layout for a new map

`sceneMarkers` points to a folder of saved Editor node JSON files. Supply one `WorldSettings` and one dry `PlayerSpawn`, plus any deposits, blockers, or physics bodies for the map. The layout supplies the initial world ID and origin. `WorldSettings.position` is the minimum X/Z corner in Editor centimetres, so `[-12800, 0, -12800]` centres a 256 m map. LibreTerrain's horizontal Y maps to gameplay Z. Marker Y values are ground-relative offsets in Editor centimetres. Place deposits at 2 m tile centres, with a dry footprint plus a 1 m margin and a maximum grade of 10°. Use `metadata.treeCorridorsCm` on WorldSettings for walking clearances, or paint paths and meadows in Terrain Lab. The importer uses `terrain/landscape.json` unless the marker supplies a `terrainSource` in the scene's `terrain/` directory.

### Convert or restore files separately

Use `--out <terrain-source.json>` for terrain-only conversion. A scene import that changes files prints the backup location under `tmp/terrain-import-*`. Its `previous/` folder contains the original bytes of replaced or removed files, and `changes.json` lists the newly created files. Restore the archived files to the reported scene and remove the listed new files to undo that import. The importer validates the proposed scene first and rolls back its writes if the saved scene fails compilation.

### Check water infrastructure

Both scene imports, including `--dry-run`, and terrain-only exports with lakes test the 1 m construction grid using the game's pump and return placement rules. Each usable source needs a pump intake and a return outlet at separate, non-overlapping sites. The check respects foundation grade, water depth, shoreline reach, and the saved scene's deposits and blockers when a scene is selected.

If none of the water sources can host both machines, the import fails before changing files. If at least one can, the import succeeds and names any inaccessible sources in warnings. A Game scene needs at least one water source. A dry terrain-only export can still be prepared for a later bake.

Sources covering at least **2,300 m²** also receive a capacity check. The recommended minimum is one pump or return footprint per **460 m²** of gameplay water, rounded up. That gives a target of 20 sites for Fernwater Lake at 9,140 m². The check looks for footprints that can be used simultaneously and counts a footprint once across its valid rotations. A shortfall is an authoring warning. The existing minimum of one usable pump and return pair still controls whether import succeeds.

The converter preserves 16-bit elevations, emits shared vertices in 64 m chunks, and uses the final heightfield triangles to identify submerged tiles under each named water body. Terrain slopes and heightfield cliffs travel with the bake. Scrapworks supplies its own materials and restoration-driven vegetation.

Node game and tooling suites use Vitest's real Node environment and [shared runner defaults](../testing/vitest-node.ts). Vite reads source aliases from the repository's TypeScript configuration. The [alias-resolution regression](../testing/typescript-resolution.test.ts) verifies aliased and relative imports share module identity and native packages still resolve. Run `yarn test:tools` and `yarn test:game` after changing import paths; Angular browser compilation remains independently managed by the Angular CLI.

### Apply a Terrain Lab authoring layout

Pass `--layout <terrain-lab-layout.json>` with `--scene` to apply the spawn and deposit placements exported by the standalone Terrain Lab editor. Deposits may hold any resource in the [resource catalogue](../../src/content/resources.ts). The file uses local metres from the minimum X/Z corner and must match the imported terrain dimensions. Use `--dry-run` to validate the final terrain, water and layout together. This layout replaces the spawn and deposits even when rebaking the same map. A terrain-only rebake without `--layout` uses the saved placement.

When the profile supplies `sceneMarkers`, use the same map ID in Terrain Lab. The profile still supplies world settings and any other authored markers when switching maps. For a new map with a layout and no marker directory, the importer creates centred world settings.

If the layout contains `waterBodies`, it supplies the complete water list in place of the profile's masks. Each entry has an ID, a basin pin in local metres at a 2 m tile centre, and its own `levelM`. The importer applies `heightOffsetM` and fills each basin on the final heightfield through submerged shared edges. Dry pins and overlapping bodies report the affected IDs. The usual pump and return checks then use the resulting water bodies. A layout without `waterBodies` uses the profile's masks.
