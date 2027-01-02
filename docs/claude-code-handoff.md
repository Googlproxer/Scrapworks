# Scrapworks handoff for Claude Code

Scrapworks is a browser-first 3D factory-restoration game. The player starts empty-handed, salvages and crafts materials, researches and automates production, then restores a damaged landscape. This handoff records the checkout on 18 December 2026. Use the current task to set scope and check the current branch, source, and tests when a detail may have changed.

## Start the trial

Open a PowerShell terminal in the existing Windows checkout. If `claude` is missing, install Claude Code using Anthropic's setup instructions and sign in on first launch. The root `CLAUDE.md` imports the shared `AGENTS.md` rules. In Claude Code, run `/context all` and check the Memory files list for `CLAUDE.md`. [Claude Code setup](https://code.claude.com/docs/en/setup) · [Project instructions and imports](https://code.claude.com/docs/en/memory)

```powershell
Set-Location 'L:\Angular\scrapworks'
git status --short --branch
claude
```

For a read-only first session, paste this prompt into Claude Code.

> Read `docs/claude-code-handoff.md` and the rules imported from `AGENTS.md`. Check the current branch, working tree, and recent commits. Tell me which authored map is active, where you would start a Field Kit UI change, and which checks are local-only. Keep this first pass read-only. Wait for my first task after reporting what you found.

When switching back between agents, resume from the same branch and use `git status`, `git diff`, and the latest verification results. A task handback should name the branch, summarize changed behavior and remaining work, and record the commands that actually ran.

## Checkout at handoff

- The starting checkout was clean on `master` at `d8f9352`, matching the local `origin/master` ref. Check Git for subsequent work and GitHub for live CI status when needed.
- The active map is the **Terrain Lab basin** (`release-basin`), which replaced Fernwater Basin after this handoff. Its 512 × 512 terrain tiles at 2 m each cover 1,024 m × 1,024 m. Use the checked-in scene and the focused compile test for the current map. [World settings](../assets/game.scene/nodes/terrain-lab-world.json) · [Map compile test](../tools/world/compile.test.ts)
- Recent changes include the native unsaved-progress warning and the hide-tab autosave path, indexed pipe-levelling neighbours, development-only UI previews and testing checkpoints, optional Terrain Lab layouts with lake basins, and item storage and factory workflow improvements. Keep raw Mixamo downloads in local source storage and follow the documented provenance and export policy for runtime derivatives. [Save lifecycle](design/save-resilience.md) · [Art sources](../art/README.md)
- The roadmap records M1–M10 complete; the user accepted M10 after their playtest on 17 December 2026, and later work follows playtest feedback. The UI layout overhaul has since been completed, and regional goals are still in development. Final hardware/asset qualification remains a separate open follow-up. November measurements describe their recorded build and hardware. [Roadmap](plans/README.md) · [Final qualification](plans/portfolio-assets-and-final-qualification.md) · [Fibery tracker](plans/fibery-tracking.md)

## Run and verify

The project uses Angular 22, TypeScript 6, Babylon.js 9, and Yarn 4.18.1 through Corepack. Node 26 is the CI baseline and Node 26.13.0 was available in the handoff shell. On a fresh checkout with package registry access, use these commands. The development server is at `http://localhost:4200`. [Setup and commands](../README.md) · [Package scripts](../package.json)

```powershell
node --version
yarn --version
yarn install --immutable
yarn test:setup
yarn dev
```

The handoff shell had installed dependencies, but Corepack could not resolve `repo.yarnpkg.com` to fetch the pinned Yarn release. If you see the same error in a network-restricted session, check package host access or use the cached pinned release. The documentation check can run directly with `node tools/cleanup/check-docs.ts`.

`yarn dev` exports the saved Editor scenes before serving Angular and watches saved authoring inputs. The watcher retains the last working export after a failed save/export. Run `yarn scenes:export` before direct Angular commands and regenerate `public/scene/` and `src/scripts.ts` when starting from a fresh checkout. [Scene export workflow](../tools/scenes/README.md)

| Change | Checks and entry points |
| --- | --- |
| Angular UI, input, focus, or save controls | `yarn lint` and `yarn test:unit`. Use `/dev/ui` for fixture-based HUD, Field Kit, and inspector work. CI uses `yarn test:ci` for focused Chromium, AXE, and IndexedDB coverage. |
| Simulation, session, command, or save logic | `yarn test:game` for plain Node tests and strict types. Use the browser unit suite when UI, browser events, or IndexedDB behavior also changes. |
| Terrain, scene export, or tooling | `yarn test:world`, `yarn test:export`, or `yarn test:tools` as appropriate. Run `yarn docs:check` after docs or diagram changes. |
| Compiled worker or build boundary | `yarn build:prod:stats` then `yarn test:worker:smoke`. This uses a bounded fixture and belongs in CI. |
| Full gameplay, real Babylon rendering, or longer browser diagnostics | Run locally and manually. Use `yarn test:renderer` or the relevant acceptance command in the test guide. Keep virtual and accelerated gameplay, factory-control routes, loading/stall, save/research, and development-reload diagnostics out of GitHub Actions, including manual workflows. Preserve the local-only guards. |

The CI runtime and cost limit is a hard project constraint. Use focused tests or fixture-based checks for CI. Cover keyboard interaction, focus return, contrast, and AXE for UI changes. [Test guide](../tests/README.md) · [CI workflow](../.github/workflows/ci.yml)

## Where to make changes

| Area | Start here |
| --- | --- |
| Angular gameplay UI | `src/app/features/game/` for the gameplay page, HUD, Field Kit, and machine and utility inspectors. `GameRuntimeService` is the Angular façade. Import the relevant production component into a preview when adding fixture coverage. [Game UI](../src/app/features/game/) · [UI preview](../src/app/features/ui-preview/) |
| Authoritative gameplay | `src/simulation/` for movement, inventory, production, research, logistics, ecology, and world state. `src/content/` holds typed catalogues and balance data. Keep simulation, core, and contracts independent of Angular, Babylon, DOM, storage, and wall-clock reads. [Simulation](../src/simulation/) · [Content](../src/content/) |
| Session, worker, and presentation | `GameSession` owns the host's fixed 20 Hz tick. One worker owns Miniplex and Rapier. The UI and Babylon send commands and consume detached views. Keep `GameState` for renderer lifecycle, `WorldState` for mutable gameplay, and `WorldDefinition` for authored starting data. [Runtime architecture](decisions/runtime-architecture.md) · [Worker entry](../src/workers/simulation.worker.ts) |
| Saves | Angular owns the browser lifecycle and UI. `SaveCoordinator` serializes capture and commit operations, Dexie/IndexedDB stores named runs and revisions, and the worker validates and reconstructs snapshots. Use the save-resilience design and codec for schema and compatibility. A changed authored definition can invalidate continuation, so check map compatibility when changing terrain or markers. [Save design](design/save-resilience.md) · [Persistence](../src/persistence/) |
| Scene and source art | Babylon owns world presentation. `scrapworks.bjseditor` is the one scene-authoring project. Work from `assets/` scene sources, keep editable art and provenance in `art/`, and stage approved runtime derivatives as documented. Convert Editor centimetres to gameplay metres at the boundary. [Scene sources](../assets/README.md) · [Art: start here](art/README.md) |

For UI polish, use `/dev/ui/field-kit?fixture=workshop&tab=research` or `/dev/ui/inspection?fixture=recycler-working` to work with real components and deterministic data without loading a game or touching saves. For gameplay checks that need a live world, use the development-only **Dev Tools → Testing checkpoints** when a prepared research/inventory stage is sufficient. To see what a save really holds, open the save inspector at `/dev/saves`. To change production, recipe or research numbers, use the [balancing tool](design/balance/README.md#balancing-tool) at `/dev/balance`. Keep all four outside production and distinguish prepared checks from a fresh earned run. [Preview guide](../README.md#getting-started) · [Checkpoint UI](../src/app/features/game/dev-tools/)

Keep new or moved Angular components together in their own folders with TypeScript, external HTML, styles, and any tests. Reserve space for conditional copy and status so controls stay anchored through live machine cycles. Use the repository's RxJS lifecycle adapters for programmatic events and keep ordered simulation hooks deterministic. [Repository rules](../AGENTS.md) · [Event handling](decisions/event-handling.md) · [Field Kit design](design/scrapworks-ui-ux-overhaul.md) · [Opening progression](design/scrapworks-opening-progression-redesign.md)

## Workstation tools and project context

- **Babylon Editor.** Routine shell builds and tests use the repository's installed dependencies. For live scene editing, open `scrapworks.bjseditor` in Babylon.js Editor 5.5.2, then verify the active scene with `node tools/editor-mcp/check.ts`. The repository launcher starts the official stdio MCP server. If Editor discovery fails, the setup guide documents `SCRAPWORKS_BABYLON_EDITOR_PATH`. For optional Claude registration, run the command below from the Scrapworks checkout and inspect the connection with `/mcp`. [Editor setup](plans/babylon-editor-setup.md) · [Claude Code MCP](https://code.claude.com/docs/en/mcp)

  ```powershell
  claude mcp add --scope local --transport stdio babylon-editor -- node (Resolve-Path 'tools/editor-mcp/run-server.mjs').Path
  ```
- **Terrain Lab.** This is a sibling checkout at `L:\Angular\terrain lab`. Its `docs/authoring-guide.md` documents `npm run dev` and the LibreTerrain heightfield workflow. Rebake the final landscape after elevation edits. First validate the Scrapworks import with `--dry-run`. A layout with `waterBodies` supplies the complete lake list. A marker-only layout retains the profile's water masks. [Terrain importer](../tools/world/README.md) · [Authoring design](design/standalone-world-authoring.md)
- **Tracking and evidence.** Fibery was discontinued in December 2026; its receipts and references are historical. The roadmap, milestone plans and design docs carry plans and durable decisions, and the TypeScript catalogues own balance. Detailed `docs/reports/` output is ignored and may be available only in the original checkout. [Roadmap](plans/README.md) · [Balance history](design/balance/README.md) · [Docs index](README.md)
