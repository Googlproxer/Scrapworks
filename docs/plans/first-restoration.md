# First Restoration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the first greenhouse restore a larger circle and grow it into a lasting garden of trees and flowers.

**Architecture:** The simulation saves a small list of gardens, one for each place a greenhouse has worked. Tree placement stays one shared function that both collision and drawing call, now with the gardens as an input. The renderer adds flowers and richer grass inside gardens and rebuilds only the patches a new garden touches.

**Tech Stack:** TypeScript, Babylon.js thin instances, Vitest.

**Spec:** [Exploration and regional goals](../design/exploration-and-regional-goals.md#the-first-restoration)

## Global Constraints

- Greenhouse reach is 16 m and its work is 70 points/s. Power, water and construction cost do not change. The air scrubber keeps its 8 m reach.
- A garden overrides the rule that rocky highland grows no trees.
- Water, steep ground, buildings, painted meadows, tree corridors and a walkable ring around the greenhouse stay clear of trees.
- A garden remains after its greenhouse is removed. Pollution makes its plants retreat as land health falls.
- Simulation, contracts and core stay free of Angular, Babylon, DOM and wall-clock dependencies.
- No full playthroughs or real-renderer suites in CI.
- Existing saves on the same map keep loading. A save without gardens is valid.

## Review Focus

- A greenhouse moved by a metre many times: the garden list does not grow each time (Task 2).
- A greenhouse placed on land that is already healthy: it does no work, so no garden appears (Task 2).
- A save made before gardens existed: it loads, and a working greenhouse then adds its garden (Task 2).
- A garden crossing a 64 m patch edge: trees are neither doubled nor missing at the edge (Task 3).
- A garden created while the player is far away: its plants appear when the player returns (Task 4).

---

### Task 1: Larger, faster greenhouse

**Files:**
- Modify: `src/content/environment.ts`, `src/simulation/landscape-health.ts`
- Modify: `docs/design/restoration-catalogue.md`, `docs/design/world-architecture-and-environmental-restoration.md`
- Test: `src/simulation/landscape.test.ts`

**Interfaces:**
- Produces: `ENVIRONMENT_SETTINGS.greenhouseReach = 16`, `ENVIRONMENT_SETTINGS.scrubberReach = 8`, `ENVIRONMENT_SETTINGS.greenhouseInfluence = 70`.

- [x] **Step 1: Write the failing test** `a supplied greenhouse restores 16 m of open land in under five minutes`. On a flat 200 m world with no water, call `plan` once per second with `positive: settings.greenhouseInfluence * 4`, running recovery every tenth call.

```ts
expect(health.landHealthAround(position, 16)).toBeCloseTo(100, 5);
expect(seconds).toBeGreaterThan(240);
expect(seconds).toBeLessThan(300);
expect(health.landHealthAround({ ...position, x: position.x + 30 }, 4)).toBe(0);
```

- [x] **Step 2: Run it.** `yarn vitest run --config vitest.game.config.ts src/simulation/landscape.test.ts`. Expected: FAIL.
- [x] **Step 3: Add the settings** and make `range(kind)` in `landscape-health.ts` read the two reach values.
- [x] **Step 4: Run** `yarn test:game`. Expected: PASS. Where a test fails because it assumes a 12 m reach, move its sample points outside 16 m. Do not loosen an assertion.
- [x] **Step 5: Update both documents** with the new reach and rate, then commit.

### Task 2: Gardens in the simulation

**Files:**
- Modify: `src/contracts/environment.ts`, `src/contracts/factory.ts`, `src/simulation/environment.ts`, `src/simulation/environment-capture.ts`, `src/session/factory-cache.ts`
- Create: `src/simulation/gardens.ts`
- Test: `src/simulation/gardens.test.ts`, `src/simulation/published-changes.test.ts`

**Interfaces:**
- Consumes: `ENVIRONMENT_SETTINGS.greenhouseReach`.
- Produces, in `src/contracts/environment.ts`:

```ts
/** Land a greenhouse has worked. It keeps its plants after the greenhouse is gone. */
export interface Garden {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly radius: number;
}
```

- `EnvironmentResources.gardens?: readonly Garden[]`, `EnvironmentSummary.gardens?: readonly Garden[]` and `FactoryChanges.gardens?: ListChanges<Garden>`.
- `withGarden(gardens: readonly Garden[], position: { x: number; z: number }, radius: number): readonly Garden[]` in `gardens.ts`. It returns the same array when a garden centre with at least that radius is already within 4 m, and otherwise a new array with ID `garden:<index>`.

- [x] **Step 1: Write the failing tests.**
  - `withGarden` returns the same array for a position 3 m away, and adds a second garden at 5 m.
  - A supplied greenhouse on dead land adds one garden of radius 16 after its first second of work.
  - A supplied greenhouse on land at 100% health adds none.
  - Removing the greenhouse keeps the garden, and it survives `capture()` and a reload.
  - A snapshot with `gardens` deleted loads, and a working greenhouse then adds one.
  - A snapshot with a garden outside the map, a duplicate ID or a radius of 0 is rejected.
  - The published list is sent once when a garden is added and not again on the next publication.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement.** In `EnvironmentSystem.finish()`, landscape worlds only, call `withGarden` for each greenhouse whose `positive` is above zero. Publish with a `ListTracker`, as pipes are. Add `gardens` to the saved keys and validate it.
- [x] **Step 4: Run** `yarn test:game`. Expected: PASS.
- [x] **Step 5: Commit.**

### Task 3: Garden trees, shared by drawing and collision

**Files:**
- Modify: `src/core/tree-sites.ts`, `src/simulation/tree-collision.ts`, `src/simulation/ecs-runtime.ts`
- Test: `src/game/rendering/terrain/landscape-trees.test.ts`, `src/simulation/tree-collision.test.ts`

**Interfaces:**
- Consumes: `Garden`.
- Produces:
  - `TreeSite.garden?: true`
  - `treeSites(world, left, bottom, gardens: readonly Garden[] = []): TreeSite[]`
  - `treeGrowth(health: number, garden?: true): number`. Outside a garden it is unchanged. Inside, growth runs from 0 at 50% health to 1 at 100%, so trunks turn solid at 75%.
  - `gardenAt(gardens, x, z): Garden | undefined`, returning the garden whose centre is nearest among those containing the point.
  - `TreeCollision.near(movers, health, gardens)`

**Placement values:** garden trees use the existing painted-forest plots, so `MAX_TREES_PER_PATCH` does not change. The chance is 0.8 within half the radius and 0.5 beyond it, on any habitat. A painted meadow stays at 0 and a painted forest stays at 0.9. No trunk stands within 5 m of a garden's centre.

- [x] **Step 1: Write the failing tests.**
  - With no gardens, `treeSites` returns exactly what it returned before.
  - One garden on flat highland (`defaultElevation: 27`) grows between 15 and 60 trees, all within 16 m and none within 5 m of the centre.
  - Meadows, corridors, water and slopes stay clear inside a garden.
  - A garden centred on a patch edge gives no two trees closer than 1.6 m, the spacing painted forests already have, and the two patches together match the count expected from a shifted patch origin.
  - `treeGrowth(0.75, true)` is 0.5 and `treeGrowth(0.75)` is 0.
  - A garden tree at 80% health stops the player. The same tree without the garden does not exist.
- [x] **Step 2: Run them.** Expected: FAIL.
- [x] **Step 3: Implement.** `TreeCollision` drops its cached patches when it is given a different gardens array.
- [x] **Step 4: Run** `yarn test:game`. Expected: PASS.
- [x] **Step 5: Commit.**

### Task 4: Draw the garden

**Files:**
- Create: `src/game/rendering/terrain/flower-geometry.ts`
- Modify: `src/game/rendering/terrain/terrain-layout.ts`, `src/game/rendering/terrain/landscape-terrain.ts`, `src/game/rendering/terrain/landscape-trees.ts`, `src/game/views/environment-views.ts`
- Modify: `docs/art/asset-list.md`
- Test: `src/game/rendering/terrain/terrain-layout.test.ts`, `src/game/views/environment-views.spec.ts`

**Interfaces:**
- Consumes: `treeSites`, `treeGrowth` and `gardenAt` from Task 3, and `EnvironmentSummary.gardens`.
- Produces:
  - `flowerGeometry(): { positions: number[]; indices: number[]; normals: number[] }`, a placeholder stem and folded petals of at most 40 triangles.
  - `createGardenFlowers(world: WorldDefinition, bounds: PatchBounds, gardens: readonly Garden[]): readonly FlowerCandidate[]`, where `FlowerCandidate` has `x`, `z`, `yaw`, `height`, `rank` and `colour`. Name the existing bounds shape in `terrain-layout.ts` `PatchBounds`.
  - `LandscapeTerrain.update(position, health, blocked, gardens)`

**Appearance values:** flowers sit on a 1.2 m grid with a 40% chance per square, 0.2 to 0.35 m tall, in cream, coral or yellow taken from the art bible palette. They appear between 35% and 75% health by rank. The ground is painted 1.55 times greener than its health, so no bare soil shows at full health. Grass and shrubs inside a garden grow at valley rates, highland included.

- [x] **Step 1: Write the failing tests.**
  - Flowers are repeatable, lie inside a garden and never stand in water. There are none without gardens.
  - Two neighbouring patches share no flower position.
  - A new garden rebuilds only the detailed patches it touches.
  - A garden added while its patch is out of range is drawn when the player arrives.
  - Dropping health to 0 hides the garden's flowers and trees, and restoring it shows the same ones.
- [x] **Step 2: Run them** with `yarn test:game` and `yarn test:unit`. Expected: FAIL.
- [x] **Step 3: Implement.** Use one flower mesh per detailed patch with thin instances and per-instance colour.
- [x] **Step 4: Run** `yarn test:game`, `yarn test:unit` and `yarn lint`. Expected: PASS.
- [x] **Step 5: Add a Flowers row** to the plants section of the asset list, marked as a placeholder. Commit.

### Task 5: Check it in the game

**Files:**
- Modify: `docs/design/exploration-and-regional-goals.md`, only where the built values differ.

- [x] **Step 1: Load Release Basin** in the production build from a prepared save with one supplied greenhouse near the spawn lake.
- [x] **Step 2: Take screenshots** at 0%, about 50% and 100% from the default 12 m camera and the furthest zoom, plus one on highland. Check that the garden reads as a green spot surrounded by brown and that the greenhouse can still be reached and wired.
- [x] **Step 3: Compare frame time** with master at the finished garden, using the existing render bench.
- [x] **Step 4: Tune** tree and flower density if the garden looks sparse or blocks access, and update the values in this plan and the design.
- [ ] **Step 5: Open the pull request** with the screenshots attached in the project thread.
