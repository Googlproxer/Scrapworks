# Scrapworks art resources

Editable art projects, source assets, references, exact prompts and provenance live here. For how things should look and what is still to make, [start here](../docs/art/README.md): that page leads to the [art bible](../docs/art/art-bible.md) and the [asset list](../docs/art/asset-list.md). This page only indexes the files.

| Directory or record                | Contents                                                                                                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [characters/](characters/)         | Character identity/finish references, editable model sources and the [current v3 animated runtime derivative](characters/Protag/v3/runtime/README.md).                   |
| [world/](world/)                   | Environmental progression concepts.                                                                                                                                      |
| [KayKit terrain scatter](world/kaykit-forest-v1/README.md) | Selected user-supplied CC0 sources, exact provenance, compact geometry derivative and the first layered-land/scatter integration. |
| [KayKit resource deposits](world/kaykit-resource-bits-v1/README.md) | Selected user-supplied CC0 models, exact provenance and the compact geometry that every resource deposit is built from. |
| [machinery/](machinery/)           | Machine and production progression concepts.                                                                                                                             |
| [branding/](branding/)             | Logo and approved gear-and-leaf favicon sources, exact prompts and preparation records.                                                                                  |
| [ui/](ui/)                         | Cursor and menu backdrop sources; accepted UI screen concepts; [reusable UI kit](ui/kit/v1/README.md); [UI resource, tool and machine sprites](ui/sprites/v1/README.md). |
| [generation.json](generation.json) | Exact generation prompts and input/output provenance for the retained concepts.                                                                                          |
| [M10 concepts](concepts/m10-2026-11-12/README.md) | Four gameplay proposals and 32 individual world/machine/character/feedback/prop concepts, exact prompts, references and a local review gallery; implementation and approval remain separate. |
| [Extractor upgrade progression](concepts/extractor-upgrade-progression-v1/README.md) | Accepted five-stage stationary extractor overview and Blender modelling references; the [machinery design language](../docs/art/art-bible.md#machines) governs future machine families. |
| [Scrap buggy](concepts/scrap-buggy-v1/README.md) | Preferred stage 1 concept sheet and in-world view for the first vehicle, with its prompts and the size questions to settle before modelling. |
| [Terrain, water and small scatter](concepts/terrain-water-scatter-2026-11-12/README.md) | Six follow-up concepts, a layered-terrain/water-volume brief and fifteen Meshy prompts for low-poly rocks, plants and optional bank shape studies. |
| [Shader/material source and tests](shaders/protagonist-builtins/README.md) | Approved I material source and attribution, original built-in/blending comparisons, and local WebGL review renders. The runtime reuses I for the protagonist; world objects remain in their separate asset pass. |

Keep project files, source textures, previews, available licensing and provenance together. Preserve original sources when making runtime derivatives and document their preparation. Current automation lives in [tools/art/](../tools/art/). Active Editor scenes/imports remain in `assets/`, live runtime derivatives in `public/assets/`, and generated scene exports in ignored `public/scene/`.

The world/machinery images and retained modelling references guide the 3D design; the [art bible](../docs/art/art-bible.md#painted-finish) describes the approved flat finish. The south-idle illustrations have been retired. World sprite sheets and terrain atlases were retired in the [28 October cleanup](../docs/plans/3d-cleanup.md). Their original prompts remain only where they explain the generation chain of retained concepts; `generation.json` identifies the retired inputs and their Git recovery commit. The current [UI sprite set](ui/sprites/v1/README.md) supplies interface illustrations only.

## Opening the Blender protagonist

Open [Protag-v3.blend](characters/Protag/v3/Protag-v3.blend) for the editable authoring source. The [current runtime derivative guide](characters/Protag/v3/runtime/README.md) documents the private Mixamo input, animated Blender derivative, full material, validation and reproduction. Preserve the full source mesh: the user owns later polygon optimisation. Earlier source versions live under [Protag/](characters/Protag/); the [v2 derivative record](characters/protagonist-runtime-v2/README.md) is historical.

## Recovering retired MPFB sources

The separate MPFB experiment is preserved at Git commit `10be8a1f14ab3966eac7cc16bfc96b55d911a8af`, under `art/characters/3d/protagonist-mpfb-v1/`. That directory contains its editable Blender project, rigged GLB, library, licensing, README and original validation. Recover it into a separate directory to consult those records:

```sh
git archive --format=zip --output=retired-mpfb-sources-10be8a1.zip 10be8a1f14ab3966eac7cc16bfc96b55d911a8af art/characters/3d/protagonist-mpfb-v1
```

The retired experiment's reproduction tools are recoverable from the cleanup's pre-removal commit. See [cleanup recovery](../docs/plans/3d-cleanup.md#recovery) and [retired scene sources](../assets/README.md#recovering-retired-scene-sources). Active runtime sources have their own provenance; the MPFB licence does not establish rights for the separate user-supplied model or animation archive.
