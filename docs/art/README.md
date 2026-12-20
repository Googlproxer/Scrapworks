# Scrapworks Art Document

Updated 24 November 2026. Active production direction: fully 3D world and character with the established flat painted finish.

This document owns visual identity, camera/readability, and 3D asset preparation. The [GDD](../design/GDD.md) owns gameplay; the [TDD](../design/TDD.md) owns architecture.

Art projects, source assets, references and provenance are organised under the root [art/ directory](../../art/README.md). This document contains visual guidance.

## Current repository assets

- The [M10 runtime asset decisions](runtime-asset-decisions.md) record the completed 11–12 November audit, all 19 placeable kinds, selected replacements/polish, provenance gaps and final qualification work. Detailed screenshots and measurements remain local.

- The user-approved [gear-and-leaf favicon](../../art/branding/favicon.json) is applied at 16/32/64 px with transparency and explicit browser icon sizes. Source, exact extraction prompt and hashes are retained under `art/branding/`; reproduce with `node tools/art/prepare-favicon.ts`.

- The new [M10 concept set and gallery](../../art/concepts/m10-2026-11-12/README.md) supplies four full gameplay proposals and 32 individual asset/group sheets covering every audited replacement/polish area. These are image-only concepts for review, with exact prompts/reference provenance. They target both asset work and the required renderer/shader pass; they do not establish implemented models, shaders or final qualification.

- The [terrain, water and small-scatter follow-up](../../art/concepts/terrain-water-scatter-2026-11-12/README.md) develops the user's layered-terrain brief with six additional boards and fifteen Meshy prompts. It explores rotatable base variants, independent patch/scatter layers, simple real 3D stones/plants and shaped banks that expose the basin as simulation water volume falls. The gameplay view is concept art; this follow-up changes no runtime presentation or gameplay.

- On 13 November the user supplied KayKit's free nature pack and requested the first layered-terrain integration, deferring water. [Selected sources, actual mesh counts and runtime preparation](../../art/world/kaykit-forest-v1/README.md) now support procedural ground patterns, irregular small stones and health-dependent grass/shrubs. These are real production-renderer changes; [local prepared-state screenshots](../reports/rendering/2026-11-13/layered-terrain/) remain separate from the earlier generated concepts. Final density/palette review and hardware qualification remain open.

- The user-accepted [UI screen concepts](../../art/ui/concepts/2026-11-10/redesigns/) establish the cream, navy and coral scrappy interface direction. The [reusable UI kit guide](ui-kit.md) owns shared pieces, fixed-corner construction and responsive dialog rules; [editable sources and preview pages](../../art/ui/kit/v1/README.md) remain in art/. The [runtime UI integration](ui-runtime.md) now applies the kit across the application, using a shared theme and the resource/tool/machine sprites.

- The first [UI sprite set](../../art/ui/sprites/v1/README.md) covers all 28 current inventory items/placeables, the MiniFab, and two water-quality indicators. [Generated originals and exact prompts](../../art/ui/sprites/v1/generation.json), transparent PNG sizes, an atlas and a local review gallery remain under `art/ui/sprites/v1/`. This image-only pass awaits user review and is not integrated into runtime UI.

- The menu and loading screens use responsive WebP logo derivatives (320/640/1024 pixels) and an original flat-painted restoration landscape. The user requested discarding the previous blue/green backdrop during the audit; its source was removed and its possible Phaser origin remains unverified. New [source, exact prompt and conversion provenance](../../art/ui/menu-backdrop.json) remain under `art/ui/`; logo originals remain under `art/branding/`. Reproduce them with `node tools/art/prepare-menu-images.ts`; the logo retains its transparent padding and aspect ratio. The main menu links the shipped [asset credits](../../public/attributions.html), including the confirmed free-plan Meshy model's CC BY 4.0 notice and separate Mixamo credit.

- The retained [modelling references](../../art/characters/References/) and model sources preserve character identity. The approved flat finish is described below; the earlier south-idle illustration has been retired, with its exact edit prompt retained in the [generation log](../../art/generation.json).
- The retired [MPFB character experiment](../../art/README.md#recovering-retired-mpfb-sources) is recoverable from Git with its editable Blender/rigged GLB sources, licensing and original validation. Its source mesh statistics are distinct from the separately authored runtime model.
- The current [editable protagonist source](../../art/characters/Protag/v3/Protag-v3.blend) and a private Mixamo archive supply the [v3 runtime derivative](../../art/characters/Protag/v3/runtime/README.md). The active Game scene provides its neutral presentation binding. The complete mesh is retained at the user's request; polygon optimisation remains with the user. Earlier character sources are grouped under `art/characters/Protag/`.
- World and machinery comparisons remain useful visual concepts. The [generation log](../../art/generation.json) and individual branding/UI records preserve exact provenance; historical reference inputs are identified by their recovery commit.
- Milestone 6 uses seven original editable procedural machine silhouettes with flat materials, distinct ports/terminals and saved-topology wires. Their [source and provenance](../../art/machinery/runtime-prototypes.md) remain with the machinery references.

## Agreed visual direction

- A damaged planet gradually recovers into a green environment.
- Use a fully 3D world and protagonist, viewed from an angled overhead camera on a square construction grid.
- Preserve broad flat colour areas, restrained highlights, simplified texture, and readable material/shadow shapes.
- Machinery progresses from improvised salvage through modern and refined industrial forms to seamless advanced technology.
- Preserve the adult female engineer's identity and the tank top/lowered-jumpsuit design, with empty hands and no supplied equipment.
- Keep the character, ports, placement footprints, and interactive objects legible at normal gameplay scale.

## Camera and painted finish

The authored perspective camera starts at 45 degrees and a 12 metre radius with field of view 0.8 radians. Pitch is bounded to 20–75 degrees, radius to 6–24 metres; right dragging rotates and free panning is disabled. Compare orthographic projection in the same fixture when assessing placement/readability; it remains a 3D option. The two-metre construction grid is invisible in gameplay; only the player's cursor highlights a cell. Surface detail must cross cell boundaries without lines, border fades or per-cell colour seams.

Gameplay dimensions are metres; Editor scene coordinates are centimetres. Logical footprints and ground-plane positions remain independent of rendered mesh bounds. Character scale, pivots, occlusion, and selection must be checked in the browser, including at different camera rotations and viewport sizes.

Translate the preferred flat finish into 3D geometry, material response, textures, and controlled lighting. Check the finish across camera rotations. UI images and bitmap textures remain valid assets.

The user clarified on 12 November 2026 that flat shading requires **renderer/shader work as well as 3D assets**. Plan a deliberate stylised lighting/material/shader pass; replacing geometry or repainting textures alone does not establish the target finish. The concept art is the shared visual target for both asset preparation and shader development.

The [stylised rendering and graphics quality implementation](../plans/stylized-rendering-and-quality.md) records the existing-shader research, comparisons and shipped protagonist presentation/quality controls. The user approved I on 12 November: five Cell lighting levels with narrow 0.025 half-width transitions, G's warm fill/sun and restrained cast shadows. Graphics presets and independent shadow/resolution settings are available from the main controls and pause menu.

The first [protagonist built-in material tests](../../art/shaders/protagonist-builtins/README.md) preserve the original/matte PBR, diffuse StandardMaterial and stock CellMaterial comparisons that led to the selection. The full mesh and source textures are retained. The protagonist is the visual acceptance benchmark; other objects' materials remain part of the user's ongoing asset updates.

The [narrow-band blending comparison](../../art/shaders/protagonist-builtins/band-softening.md) retains G's tones/lighting and records H/I/J. Its zero-width control matches G pixel-for-pixel in the tested views. The runtime reuses that exact editable material source for approved I; native Babylon handles skinning, textures, fog and shadow integration. Keep the finish at every graphics preset, including with cast shadows off.

## Preferred finish across all artwork

The approved flatter colour treatment is the preferred finish for the whole game, including characters, machines, terrain, vegetation, water, effects, and interface artwork.

Use broad base-colour areas, a small number of clearly separated shadow shapes, and restrained highlights. A base tone and a shadow tone per material are a useful starting point, with another tone where readability needs it. Simplify surface texture and small details while preserving silhouettes, major folds, construction features, and facial identity. Keep painted contours restrained and consistent.

Volume should remain clear through perspective, overlapping forms, and deliberate light and shadow shapes. Reduce smooth realistic gradient modelling, gloss, fabric grain, fine hair strands, and tiny wrinkle shading. Apply the same degree of simplification to every technological and ecological stage.

| Artwork                     | Application of the preferred finish                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------- |
| Characters                  | Broad clothing and skin colours, simple folds and shadows, recognisable faces and silhouettes |
| Machinery                   | Clear panel and material shapes, simple shadow planes, legible ports and construction details |
| Terrain and vegetation      | Grouped soil, rock, grass, and foliage shapes with limited texture detail                     |
| Water and glass             | A few deliberate reflection and transparency shapes that preserve the objects beneath them    |
| Smoke and other effects     | Compact stylised shapes with controlled opacity, motion, and fading                           |
| Interface artwork and icons | Simple colour areas and consistent contours that remain readable at small sizes               |

Smooth environmental recovery should still come from gradual changes to ground coverage, colour, plant density, water condition, and air clarity. Runtime blending and opacity changes can preserve those transitions while individual assets retain the preferred flatter finish.

### Terrain shoreline and small scatter

The user's 12 November direction calls for layered terrain with multiple rotated/shuffled base surfaces on the existing two-metre grid, plus independent broader sampling layers for patches and small detail. Break up repetition with offset/jittered placement, variable occupancy and compatible texture boundaries; a larger aligned grid alone would still reveal a pattern. Keep the candidate layout stable while local health changes plant coverage.

For this environment pass, the user prefers finding suitable existing low-poly assets to reduce AI generation. The user selected and supplied KayKit's free pack on 13 November; the [first land/scatter implementation](../../art/world/kaykit-forest-v1/README.md) uses eight selected source meshes. The other [nature-pack candidates](../../art/concepts/terrain-water-scatter-2026-11-12/existing-assets.md) remain alternatives, with Meshy prompts retained for missing shapes.

Small decorative rocks, grass and low shrubs should be real, very low-poly meshes, with abundant low growth at full health and enough clear ground for footprints, interaction and readability. Use simple folded/wedge grass blades and chunky shrub forms. Keep tiny rocks visible through shallow silhouette/shadow depth and separate them from resource deposits. The [concept brief and Meshy targets](../../art/concepts/terrain-water-scatter-2026-11-12/meshy-prompts.md) propose final Blender triangle budgets for review; they are not measured performance tiers.

Water needs a shaped 3D shore and basin. Drive its visible elevation and wetted area from the existing connected source's simulation volume, exposing damp slopes, fixed stones and the floor as it falls. Keep volume independent of health/clarity, use one coherent level per connected source, and keep the moving water surface separate from the bank geometry. The current grid/collision/buildability rules remain authoritative. The [water-level concept and presentation notes](../../art/concepts/terrain-water-scatter-2026-11-12/README.md#water-volume-and-shaped-banks) describe a future implementation; these features are not yet applied to the game.

Future generation briefs should use the approved protagonist as a finish reference. Earlier world and machinery concepts remain useful for composition and design, but their more heavily shaded treatment should be brought into the preferred style when those assets are next revised.

## Machinery progression

Use the [machinery spatial contract](../design/machinery-spatial-contract.md) for occupied cells, shared upgrade anchors, terminals, collision and clearance in Blender blockouts.

The user approved a five-stage visual progression on 24 November 2026, superseding the earlier four-stage concept. The [accepted scrap extractor progression and Blender model sheets](../../art/concepts/extractor-upgrade-progression-v1/README.md) establish the first machine-family reference. Apply the same technological progression to subsequent machine concepts, beginning with the mixed-output recycler.

| Stage                       | Design language                                                           | Construction and material cues                                                                                                                        |
| --------------------------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 — Improvised salvage      | Crusty, barely functional, assembled from whatever could be recovered     | Mismatched welded plates, crude repairs, exposed mechanisms, restrained rust and irregular paint; mechanically plausible despite the rough appearance |
| 2 — Reinforced salvage      | The original machine made sturdier and more reliable                      | Braced frames, stronger joints, better fasteners, tidier cables/pipes, partial guards and fewer improvised repairs                                    |
| 3 — Manufactured industrial | Purpose-built, dependable factory equipment                               | Standardised components, deliberate panel breaks, modular housings, painted steel, protected working parts and organised connections                  |
| 4 — Refined industrial      | Professionally engineered, clean and sleek without losing mechanical mass | Integrated housings, cleaner structural forms, recessed fasteners, enclosed routing, controlled safety markings and minimal wear                      |
| 5 — Advanced technology     | Ultra-modern, highly integrated, visibly sophisticated                    | Smooth cream/navy shells, precise joints, restrained coral accents, recessed channels and small cool/cyan status indicators; no excessive sci-fi glow |

### Machine-family identity and heavy industry

- Heavy machines such as extractors and recyclers should look solid, substantial and grounded: load-bearing frames, thick structural sections, credible foundations, and mechanisms appropriate to their actual work.
- Use a subtle steampunk influence, particularly in early stages: exposed mechanical assemblies, bolted plates, practical gauges, copper/brass accents and functional piping where appropriate. Avoid decorative gears, fantasy boilers, ornamental excess and a full steampunk aesthetic. As construction improves, integrate or simplify those details.
- Preserve each machine's distinctive functional silhouette, stationary or mobile role, existing logical footprint, orientation, material ports and separate power connection across all five stages. Do not turn stationary buildings into vehicles or add unrelated functions. The extractor's fixed vertical auger and four supports are specific to that machine, not a template to copy onto every machine.
- Upgrades should read as improvements to one recognisable machine family, not five unrelated designs or merely five recolours. Evolve structural quality, mechanism protection, material finish, routing and integration while keeping the working function legible.
- Keep the established flat-painted 3D finish at every stage: broad colour planes, restrained highlights, simple shadow shapes and readable silhouettes at the normal overhead gameplay scale. Use cream, navy/blue-grey and coral as the shared palette, with earthy salvage metals and restrained rust early on, cleaner manufactured surfaces later, and small cyan status accents at the advanced end. Avoid photorealistic grunge and noisy micro-detail.
- Use the actual [Scrapworks title logo](../../art/branding/title-logo-v1.png) when branding finished concept sheets; do not invent replacement wordmarks.

### Concept and modelling workflow

1. Review the existing machine concept, runtime silhouette and authoritative gameplay contracts before proposing upgrades.
2. Create a five-stage comparison sheet with consistent scale, camera angle, footprint and functional features. Review the lineage and visual progression before locking the direction.
3. After approval, create an individual modelling sheet for each stage, with a three-quarter view, front/side/rear/top references, key component details and material palette. Generated views are illustrative, not dimensionally authoritative; reconcile inconsistencies before modelling in Blender.
4. Preserve the accepted overview, individual sheets and a short provenance/decision README together under `art/concepts/`. Keep the prior references rather than silently replacing them.
5. Use a CI-skip marker such as `[skip ci]` (or `[actions skip]`) for commits limited to documentation and concept art. Do not apply this convention to runtime code, build/test configuration or other changes requiring CI validation.

Technological appearance and ecological health remain independent. Advanced machinery does not automatically restore its surroundings, and a healthy area can still contain older equipment. Existing machinery keeps its generation until upgraded or replaced; researching a technology should not instantly restyle the entire factory.

This is an accepted **visual design language**, not an implementation commitment for five gameplay tiers, new recipes, rates, footprints, animations or port mechanics. Existing gameplay contracts remain authoritative until separately revised.

## Environmental restoration

Preserve terrain shapes and recognisable landmarks so the player sees the same place recovering. The proposed progression begins with dusty, desaturated soil, murky water, lifeless vegetation, and restrained pollution haze. Small patches of pioneering growth give way to grass and shrubs, followed by established vegetation and clearer water and air.

Gradually change soil colour, vegetation coverage and variety, water appearance, and air clarity. Adjacent areas at different health levels should blend naturally. Keep vegetation arranged so walking routes, machines, and the protagonist remain legible.

Progression comparison art may pair healthier land with more advanced machinery to show the range of appearances. This is a comparison layout, not a requirement that those changes happen together during gameplay.

## Protagonist sample design

The protagonist sample depicts an adult woman with feminine facial features, a defined waist, practical proportions, and chestnut hair in a compact ponytail. The agreed outfit is a tank top with the upper half of the jumpsuit hanging around her waist. The current colour proposal is a pale cream tank top and coral jumpsuit, with its upper torso folded down over the hips and sleeves loosely tied at the front. Navy reinforced lower-leg panels and dark work boots preserve the established lower-body design.

The outfit begins as worn but functional clothing. Her hands are empty, and she carries no supplied tools, machinery, or backpack full of equipment. The tank top and lowered jumpsuit are agreed; the specific colours, hairstyle, and material detailing remain proposals for review. Later refinements should preserve her identifying silhouette and accents.

The south-facing idle image is a visual reference. Preserve identity, clothing silhouette and the flat finish when preparing the 3D model; model fitting and animation remain separate work.

Preserve the protagonist's major folds and facial identity while applying the shared finish rules above. The original south-idle edit prompt remains in the [generation log](../../art/generation.json); the retired illustration is no longer a required working-tree asset.

## Character readability

Combine a distinctive silhouette, a reserved accent colour, and clear light and dark separation. Keep machinery and scenery accents quieter around the character. Use a compact ground shadow during gameplay, with tall objects allowing the player to remain visible when passing behind them.

Review the same character against dusty soil, dark machinery, dense greenery, and pale advanced buildings. Check her at the expected gameplay size, not only in a large character illustration. Her identifying shapes and accent colour should survive later equipment upgrades.

## Runtime model and texture preparation

- Keep canonical editable sources and licensing separate from generated runtime exports. Preserve original files and validation records when creating optimised derivatives.
- Validate units, ground pivot, orientation, skeleton/skin binding, materials, alpha modes, normals, and reimport behavior before integrating a model.
- Prepare readable idle and walk animation when the movement milestone needs it. A rigged static import does not establish finished animation; a simple placeholder is sufficient for earlier fixture checks.
- Choose texture resolution and material complexity from the expected camera and measured target-device behavior. Source-library textures, preview images, alternate normal formats, and authoring project files do not automatically belong in browser output.
- Match machine footprints, connection ports and orientation across visual generations. Animation and effect lifetimes follow simulation views without changing rules.

The M7 conveyor rollers, sorter housing/chutes, rotated IO ports, arrows and conveyed-unit markers are original procedural prototype geometry in `src/game/views/machine-geometry.ts` and `transport-views.ts`. Their editable source is TypeScript, with no external models/textures or generated raster provenance. Conveyors remain visually low and walkable; transit markers and output arrows sit above sorter housings for readability. These silhouettes establish gameplay feedback rather than final machine artwork.

The scrap buggy is an original procedural placeholder in `src/game/views/buggy-geometry.ts`: an open tub, roll cage, seat, cargo crate and four wheels with flat materials, built in centimetres around the chassis centre with +Z forward. Its editable source is TypeScript, with no external models, textures or raster provenance. A Blender asset can replace it later without changing the simulation's chassis and wheel settings.

M8 implementation uses project-owned procedural geometry in `src/game/views/environment-views.ts`: a vertex-colored terrain mesh and bounded vegetation mesh project local health, with separate fluid lines and health/weather-driven atmosphere. These are code-authored presentation assets with no imported artwork or external licence. The Editor ground expands to the authored 40 m map; terrain/vegetation are visual only and own no collision or simulation quantities. Final authored art and target-device frame-rate qualification remain later polish.
