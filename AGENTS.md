You are an expert in TypeScript, Angular, and scalable web application development. You write functional, maintainable, performant, and accessible code following Angular and TypeScript best practices.

## TypeScript Best Practices

* Use strict type checking
* Prefer type inference when the type is obvious
* Avoid the `any` type; use `unknown` when type is uncertain
* Prefer TypeScript (`.ts`) over JavaScript for all new repository tools where feasible. Use strict type checking and update callers, tests and documentation with any entry-point changes. Keep required JavaScript host/compatibility loaders minimal and document why they remain; use another language when the tool depends on its runtime or libraries.

## CI runtime budget

* Do NOT add virtual or full gameplay playthroughs to any CI/GitHub Actions workflow, including opening/factory routes or accelerated-clock variants. Keep these diagnostics local and manually invoked. CI runtime and cost are a hard user constraint; use focused unit/component tests and fixture-based integration checks for CI coverage.
* Real-renderer integration suites and the longer production loading/stall, save/research and development-reload browser diagnostics are also local/manual only. CI uses `test:ci` for focused Chromium/AXE/IndexedDB coverage and `test:worker:smoke` for the bounded built-worker fixture. Keep local-only guards intact; do not replace them with manual GitHub Actions jobs.

## Player analytics

* When a change adds a feature that players progress through (a new machine, resource, region, vehicle or goal), add its milestone or event in the same change. [Player analytics](docs/design/player-analytics.md#adding-to-it) shows how; most need one name and one rule.

## Event handling

* Prefer RxJS for application-owned programmatic event handling: `fromEvent` for DOM/EventTarget events and `fromEventPattern` for SDK add/remove callbacks. Use the shared `fromBabylonObservable` adapter for Babylon observers so its extra `EventState` argument does not change the emitted value.
* Own teardown with a `Subscription` per lifecycle, or `takeUntilDestroyed` in Angular. Preserve capture/passive options, synchronous cancellation and one-shot behaviour. Release subscriptions before disposing their event source; replace subscriptions when their scene, device or attachment changes.
* Use a `Subject` for ordinary application-owned notifications rather than a manual listener set; use bounded replay only when the contract requires late delivery. Retain explicit dispatch where ordered callbacks must stop on invalidation or propagate failures synchronously.
* Keep Angular template/host event bindings idiomatic. Keep ordered simulation hooks and deterministic simulation/core/contracts free of RxJS. The worker's fatal-error boundary, native frame scheduler and diagnostic/benchmark instrumentation have documented exceptions; see [event-handling decision and audit](docs/decisions/event-handling.md).

## Scrapworks 3D direction and implementation ownership

* Angular owns application UI; Babylon owns world presentation; one Babylon.js Editor project owns scenes and world layout. Attached Editor scripts are presentation/scene bindings only.
* The user authorized implementation of the complete 3D migration on 23 October 2026, including runtime, simulation movement, authored-world tooling, character presentation, and cleanup. At migration Phase 7, reconcile milestone progress with verified implementation and stop; do not continue into salvage, crafting, research, machines, transport, restoration, or gameplay saves. Tests are authorized.
* Keep authoritative movement, inventory, production, research, pollution, and time in plain TypeScript. Keep simulation/contracts/core free of Angular, renderer, storage, DOM, and wall-clock dependencies.
* Distinguish renderer lifecycle `GameState`, mutable simulation-owned `WorldState`, and authored initial `WorldDefinition`. Convert Editor centimetres to gameplay metres at the boundary. Scene serialization is not a gameplay save.
* Keep source Blender projects, artwork, references and provenance together under root `art/`;  `docs/art/README.md` is the starting page for visual guidance: `docs/art/art-bible.md` owns how things look and `docs/art/asset-list.md` lists every asset and its state. Add or update the asset-list row in the same change that adds an item, building, vehicle, resource or effect, or that replaces its art. Editor-authored scenes/imports remain in `assets/`. Preserve complete active authored scene directories and exact art provenance. Retired scene sources are recovered from documented Git commits; see [scene recovery](assets/README.md#recovering-retired-scene-sources) rather than retaining duplicate archive folders. Generated exports, caches, and `src/scripts.ts` stay ignored. Update authoritative Mermaid blocks and regenerate matching `.mmd`, SVG, and PNG files together.
* Keep current documentation focused on the active 3D project. Fibery is discontinued: the TypeScript catalogues (with `src/content/balance-tuning.ts`, written by the `/dev/balance` tool, on top) and repository docs own balance and planning, and Fibery receipts and references are historical records only. Retired tools, 2D production assets and superseded guides belong in documented Git history or a verified recovery archive, not duplicate working-tree archives. See `docs/plans/3d-cleanup.md`.

## Angular Best Practices

* Always use standalone components over NgModules
* Must NOT set `standalone: true` inside Angular decorators. It's the default in Angular v20+.
* Do NOT set `changeDetection: ChangeDetectionStrategy.OnPush` explicitly. `OnPush` is the default in Angular v22+.
* Use signals for state management
* Implement lazy loading for feature routes
* Do NOT use the `@HostBinding` and `@HostListener` decorators. Put host bindings inside the `host` object of the `@Component` or `@Directive` decorator instead
* Use `NgOptimizedImage` for all static images.
  + `NgOptimizedImage` does not work for inline base64 images.

## Accessibility Requirements

* It MUST pass all AXE checks.
* It MUST follow all WCAG AA minimums, including focus management, color contrast, and ARIA attributes.
* Avoid preventable layout shifts throughout the UI. Reserve blank space for conditional content where practical, especially live status/progress/results, so controls stay anchored as state changes.

### Components

* Keep components small and focused on a single responsibility
* Use `input()` and `output()` functions instead of decorators
* Use `model()` for two-way bound properties with `[(prop)]` syntax instead of pairing `input()` with `output()`
* Use `computed()` for derived state
* Use `linkedSignal()` for state derived from multiple reactive sources that must stay synchronized
* Keep every production Angular component template in a separate HTML file, as explicitly requested by the user. Inline templates are permitted only in tests.
* Prefer Signal Forms (`@angular/forms/signals`) for new forms. They are stable in Angular v22+ and provide signal-based state, type-safe field access, and schema-based validation
* When not using Signal Forms, prefer Reactive forms instead of Template-driven ones
* Do NOT use `ngClass`, use `class` bindings instead
* Do NOT use `ngStyle`, use `style` bindings instead
* Do NOT import `CommonModule`, import only the directives and pipes the template uses, such as `AsyncPipe` or `DatePipe`
* When using external templates/styles, use paths relative to the component TS file.

## State Management

* Use signals for local component state
* Use `computed()` for derived state
* Keep state transformations pure and predictable
* Do NOT use `mutate` on signals, use `update` or `set` instead

## Templates

* Keep templates simple and avoid complex logic
* Use native control flow (`@if`,    `@for`,    `@switch`) instead of `*ngIf`,    `*ngFor`,    `*ngSwitch`
* Use the async pipe to handle observables
* Do not assume globals like (`new Date()`) are available.

## Services

* Design services around a single responsibility
* Use the `providedIn: 'root'` option for singleton services
* Prefer the `@Service` decorator over `@Injectable({providedIn: 'root'})` for new singleton services (Angular v22+)
* Use the `inject()` function instead of constructor injection
