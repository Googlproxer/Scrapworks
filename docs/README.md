# Scrapworks documentation

Updated 22 December 2026. Scrapworks is a browser-first 3D factory-restoration game. Angular owns UI, Babylon presentation and Editor markers authored layout. The single plain-TypeScript worker owns movement, the opening and first factory. Milestones 1–10 are complete: the opening, shared research, factories, transport, restoration, water, weather, coal and resilient local saves. Work since then follows playtest feedback, including regional resources with tiered research, coal and electric smelting, the buggy and its tracks, deconstruct mode and the UI layout overhaul.

## Design and planning

- [Local portfolio handoff](portfolio/README.md): objective guide, controls, local artifact, resilient saves, and portable Chromium/Firefox baseline.

- [Game Design Document](design/GDD.md): opening, progression, environmental choices and prototype scope.
- [Player progression](design/player-progression.md): agreed decisions, pacing, Mini Fabricator, research, recovery and open questions.
- [Opening catalogue](design/opening-catalogue.md): agreed crafting/research order and UI-bound safe handcrafting, with provisional costs/timings and a checked bootstrap budget.
- [First working factory catalogue](design/factory-catalogue.md): equipment, wired proportional power, bounded recycler outcomes, local buffers and bootstrap/recovery accounting.
- [Restoration catalogue](design/restoration-catalogue.md): paid water/greenhouse/storage/coal equipment, numerical dispatch, weather, conservation and health rules.
- [Progression expansion](design/progression-expansion.md): regional resources, restoration-gated deposits and the planned tiered research tree for larger worlds.
- [Exploration and regional goals](design/exploration-and-regional-goals.md): agreed design for the first restoration, greenhouse tiers, regions, the optional guide and map rules.
- [Controls](design/controls.md): the controller scheme, the contextual button and cursor, prompts that follow the device, and adding an action.
- [Player analytics](design/player-analytics.md): what the game sends to PostHog, the consent rule, the settings it needs and how to mark a team browser.
- [Balance](design/balance/README.md): the balancing tool, then the historical Fibery catalogue, whiteboards and import receipts (Fibery is discontinued).
- [Implementation roadmap](plans/README.md): ten completed milestones, work since then and what remains open.
- [Fibery project tracking (historical)](plans/fibery-tracking.md): the discontinued task board's configuration and import receipt.
- [Art: start here](art/README.md): the one starting page for art, leading to the [art bible](art/art-bible.md) (how everything should look) and the [asset list](art/asset-list.md) (what exists and what is still to make).
- [Source art](../art/README.md): editable Blender sources, references, exact prompts and provenance.

## Implementation and authoring

- [Technical Design Document](design/TDD.md): ownership, current implementation and planned systems.
- [Event-handling decision and audit](decisions/event-handling.md): RxJS event adapters, subscription ownership and native boundary exceptions.
- [Development debug drawing](plans/debug-drawing.md): object-owned wire shapes, Editor attachments, live player boundaries, category controls and production exclusion.
- [Simulation worker investigation](plans/simulation-worker-investigation.md) and [lean results](reports/simulation-worker/2026-10-30/README.md): Miniplex and bitECS qualify with compact transferred views and bounded detail subscriptions; retain Miniplex. The [rich transport study](reports/simulation-worker/2026-10-29/README.md) remains historical. The single-worker production path is implemented; additional worker partitioning remains deferred.
- [Production ECS/worker implementation plan](plans/ecs-worker-implementation.md): Step 0 is implemented and qualified, including production data/contracts, completed-tick presentation hooks, authored-world Retry and integrated acceptance checks. See the [implementation report](reports/ecs-worker-implementation/2026-10-30/README.md).
- [Game data preloading](plans/game-data-preloading.md): existing-worker warmup, reusable source downloads, foreground overlap, non-blocking menu readiness and the experiment reconciliation handoff.
- [Split physics worker experiment](plans/split-physics-worker-experiment.md): concluded 12 November 2026 with a decision to keep physics in the simulation worker.
- [3D migration](plans/3d-migration.md) and [acceptance checklist](plans/3d-implementation-checklist.md): completed migration scope and evidence.
- [Runtime walkthrough](plans/3d-phase-2-walkthrough.md): lifecycle, input, native presentation behaviors and session ownership.
- [Editor/MCP setup](plans/babylon-editor-setup.md): authoring, export and desktop tools.
- [World markers](../tools/world/README.md): authored metadata, units and compilation.
- [Export tools and policy](../tools/scenes/README.md): source boundaries, manifest-driven packaging and recovery.
- [Tool catalogue](../tools/README.md): direct commands for occasional audits, Editor checks and opt-in ECS/worker investigations.
- [Diagrams](diagrams/README.md): authoritative Mermaid sources and matching SVG/PNG exports.
- [Cleanup record](plans/3d-cleanup.md): current retirement policy and recovery sources.

## Verified implementation

Babylon is the sole renderer at `/`; `/3d` redirects to it. Angular owns menus, Controls, loading/errors and Retry. The Game scene supplies Release Basin, a 1,024 × 1,024 m landscape with three lakes and deposits of scrap, coal, iron ore, copper ore, silica, lithium salt and tourmaline, together with world markers, camera and neutral character binding. The original 20 by 20 map remains as a test fixture. The plain simulation owns fixed-step movement, collision and development-fixture placement; new worlds have empty inventory, equipment and research.

Saved markers compile into plain definitions and publish atomically with scene exports. `yarn dev` watches saved inputs and retains the last working export on failure. The host session supplies the sole 20 Hz clock to one private Miniplex worker. Its [foundation qualification](reports/ecs-worker-implementation/2026-10-30/README.md) remains dated evidence; the [Milestone 3 report](reports/milestone-03/2026-11-02/README.md) records the new inventory/salvage/research/handcraft/MiniFab loop, accessible UI and empty-handed opening route. Milestone 6 extends the same runtime with factories.

Development debug drawings attach to scene objects through TypeScript or Editor scripts. Master/category controls, player placement/collision circles and authored player axes run on the main thread using completed presentation data. Production selects a no-op backend; debug geometry and renderer modules are excluded from its dependency graph.

The [23 October migration evidence](reports/migration/2026-10-23/README.md) and later opening evidence have separate scopes. Controls preferences remain separate from M4 gameplay save/load. M5 adds shared research; [M6 factory evidence](reports/milestone-06/2026-11-08/README.md) records completed local acceptance and manual profiling limits. M7 transport and M8 environment/energy extend the same authoritative worker; see the [restoration catalogue](design/restoration-catalogue.md).

Reports, screenshots, benchmark measurements and verification receipts under `docs/reports/` stay local and are ignored by Git. Report links in the documentation refer to optional local evidence and are excluded from repository link checks. Keep durable implementation and design decisions in tracked guides; do not commit report artifacts.
