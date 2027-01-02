import { GameSessionOwner } from './game-session-owner';
import { GameStartupResources } from './game-startup-resources';
import { RendererConnection } from './renderer-connection';
import { GameInputCoordinator } from './game-input-coordinator';
import { OpeningUiController } from './opening-ui-controller';
import { DeconstructionUiController } from './deconstruction-ui-controller';
import { GameplayActions } from './gameplay-actions';
import { InspectionController } from './inspection-controller';
import { PlacementUiController } from './placement-ui-controller';
import type { GameClientOptions } from '@game/client-api';
import type { ControllerAim, WorldGuidance } from '@contracts/game-client';
import {
  afterNextRender,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  Service,
  signal,
  untracked,
} from '@angular/core';
import type { UiKeyInput } from '@contracts/game-client';
import type { GameState, SceneKey } from '@contracts/game-state';
import type { ActionFrame, ButtonControl } from '@contracts/input';

import type { DepositView, WorldCommand } from '@contracts/world';
import { depositDistance } from '@content/deposit-collision';
import { OPENING_SETTINGS } from '@content/opening';
import { environment } from '@environments/environment';
import { assertSavedMap } from '@core/authored-map';
import { savedPlayer } from '@core/saved-world';
import { SaveIncompatibleError } from '../../../persistence/save-compatibility';
import { ControlSettingsService } from '../controls/control-settings.service';
import { GraphicsSettingsService } from '../graphics/graphics-settings.service';
import {
  defaultGraphicsSettings,
  resolveGraphicsSettings,
  type GraphicsStatus,
} from '@contracts/graphics';
import { GAME_CLIENT_LOADER, type GameClientFactory } from './game-client-factory';
import { AFTER_PAINT } from '../../shared/loading/after-paint';
import { MISSING_FILE_RELOAD } from '../../shared/loading/missing-file-reload';
import { UiImagePreloader } from '../../shared/ui-images/ui-image-preloader';
import type { LoadingStatus } from '@contracts/loading';
import { SIMULATION_PORT_FACTORY } from './simulation-port-factory';
import type { DebugDrawSettings, DebugDrawStatus } from '@contracts/debug-draw';
import type { SaveSnapshot } from '@contracts/save';
import type {
  SaveBinding,
  SaveCapture,
  SaveReplacementResult,
} from '../../../persistence/save-coordinator';
import type { WorldSessionBridge } from '@contracts/game-client';
import { filter, firstValueFrom, Subject } from 'rxjs';
import { AnalyticsService } from '../../shared/analytics/analytics.service';
import type { FailureStage } from '../../shared/analytics/analytics-events';

/** A failed world cannot go on. Retry starts the renderer again, which opens the main menu. */
const simulationFailure = (error: Error | undefined): string =>
  `${(error?.message ?? 'The simulation failed').replace(/\.$/, '')}. Retry returns to the main menu, where you can continue from your last save.`;

@Service({ autoProvided: false })
export class GameRuntimeService {
  private readonly stateValue = signal<GameState>({
    phase: 'idle',
    sceneKey: null,
    errorMessage: null,
  });

  private readonly analytics = inject(AnalyticsService);
  private readonly loadClient = inject(GAME_CLIENT_LOADER);
  private readonly afterPaint = inject(AFTER_PAINT);
  private readonly reloadForMissingFile = inject(MISSING_FILE_RELOAD);
  private readonly uiImages = inject(UiImagePreloader);
  private cancelPaint?: () => void;
  private pendingScene?: SceneKey;
  private readonly createSimulationPort = inject(SIMULATION_PORT_FACTORY);
  private readonly injector = inject(Injector);
  private unsubscribe?: () => void;
  private readonly sessions = new GameSessionOwner(this.createSimulationPort, !!environment.dev);
  private readonly resources = new GameStartupResources();
  private cancelPreloadPaint?: () => void;
  private preloadStarted = false;
  /** Canonical key of the shipped map once the menu preload has read it. */
  public readonly mapKey = this.resources.mapKey;
  public readonly preloadMessage = computed(() => {
    const data = this.resources.status(),
      worker = this.sessions.warmState();
    if (data.character === 'failed' || data.definition === 'failed' || worker === 'failed')
      return 'Some data will load when you start.';
    return data.character === 'ready' &&
      data.definition === 'ready' &&
      ['ready', 'claimed'].includes(worker)
      ? 'Game data downloaded.'
      : 'Preparing game data…';
  });
  private saveHolds = 0;
  private saveConfirmationInputs = 0;
  private readonly savePreview = signal<import('@contracts/world').WorldView | null>(null);
  public readonly preparingSave = computed(() => this.savePreview() !== null);
  private sessionBridge?: WorldSessionBridge;
  private pendingSaveFocus?: {
    readonly session: import('../../../session/game-session').GameSession;
    readonly craft: boolean;
  };
  public readonly runId = this.sessions.runId;
  private readonly restoreValue = signal(0);
  public readonly restoreRevision = this.restoreValue.asReadonly();
  private readonly renderer = new RendererConnection();
  private readonly inputCoordinator = new GameInputCoordinator({
    clearInput: () => this.session?.clearInput(),
    pause: () => this.session?.setPaused(true),
  });

  private get client() {
    return this.renderer.client;
  }

  private get host() {
    return this.renderer.host;
  }

  private get generation() {
    return this.renderer.generation;
  }

  private get session() {
    return this.sessions.current;
  }

  private get definition() {
    return this.sessions.definition;
  }

  public readonly events$ = this.sessions.events$;
  private disposed = false;

  public readonly state = this.stateValue.asReadonly();
  private readonly loadingValue = signal<LoadingStatus | null>({
    task: 'Starting Scrapworks…',
    progress: null,
  });
  public readonly loading = this.loadingValue.asReadonly();
  public readonly isBusy = computed(() => this.loading() !== null);
  public readonly currentSceneKey = computed(() => this.state().sceneKey);
  public readonly isReady = computed(() => this.state().phase === 'ready');
  public readonly isLoading = computed(() => this.state().phase === 'loading');
  public readonly errorMessage = computed(() => this.state().errorMessage);
  public readonly world = computed(() => this.savePreview() ?? this.sessions.world());
  private readonly placement = new PlacementUiController({
    world: () => this.world(),
    view: () => this.session?.readView(),
    definition: () => this.definition,
    submit: (command) => this.command(command),
  });
  public readonly toolbar = this.placement.toolbar;
  public readonly activePlaceable = this.placement.active;
  public readonly placementFeedback = this.placement.feedback;
  public readonly placementLabel = this.placement.label;
  private readonly inspector = new InspectionController({
    world: () => this.world(),
    definition: () => this.definition,
    session: () => this.session,
    generation: () => this.generation,
    gameplayAllowed: () => this.gameplayAllowed(),
    setUiFocused: (focused) => this.setUiFocused(focused),
    pickUp: (target) => this.command({ type: 'pickup', target }),
  });
  public readonly selection = this.inspector.selection;
  public readonly selectedEntityId = this.inspector.selectedEntityId;
  public readonly selectionLabel = this.inspector.selectionLabel;
  public readonly inspection = this.inspector.details;
  public readonly machineInspectionId = this.inspector.machineId;
  /** The open inspector can be read from afar, but its controls wait until the player is close. */
  public readonly inspectionOutOfReach = this.inspector.outOfReach;
  private readonly gameplayActions = new GameplayActions({
    activeSlot: () => this.toolbar()?.active ?? 0,
    selectSlot: (slot) => this.selectPlaceable(slot, false),
    toggleFieldKit: () => this.toggleFieldKit(),
    placing: () => !!this.placementFeedback(),
    salvaging: () => !!this.world()?.opening?.state.salvage,
    salvageNearby: () => this.salvageNearby(),
    stopSalvage: () => this.command({ type: 'salvage', target: null }),
  });
  public readonly worldGuidance = signal<WorldGuidance | null>(null);
  private readonly locatedValue = signal<string | null>(null);
  /** Building marked in the world by the problems list's Locate action. */
  public readonly locatedMachine = this.locatedValue.asReadonly();
  private readonly openingUi = new OpeningUiController({
    world: this.world,
    selectedEntityId: this.selectedEntityId,
    depositDistance: (deposit) => this.depositDistance(deposit),
    submit: (command) => this.command(command),
    setUiFocused: (focused) => this.setUiFocused(focused),
    focusViewport: () => this.focusViewportNow(),
  });
  private readonly deconstruction = new DeconstructionUiController({
    world: this.world,
    events$: this.events$,
    submit: (command) => this.command(command),
    message: (text) => this.interactionMessages.next(text),
    setUiFocused: (focused) => this.setUiFocused(focused),
    focusViewport: () => this.focusViewportNow(),
  });
  /** Deconstruct mode state from the world, or null while the mode is off. */
  public readonly deconstructionFeedback = this.deconstruction.feedback;
  /** A working machine waiting for the player to confirm its removal. */
  public readonly deconstructionWarning = this.deconstruction.warning;
  public readonly fieldKitOpen = this.openingUi.fieldKitOpen;
  public readonly workExitWarning = this.openingUi.workExitWarning;
  private readonly debugDrawSettingsValue = signal<DebugDrawSettings>({
    enabled: false,
    disabledCategories: [],
  });
  public readonly debugDrawSettings = this.debugDrawSettingsValue.asReadonly();
  private readonly debugDrawStatusValue = signal<DebugDrawStatus>({
    available: false,
    categories: [],
  });
  public readonly debugDrawStatus = this.debugDrawStatusValue.asReadonly();
  private readonly freeCamActiveValue = signal(false);
  public readonly freeCamActive = this.freeCamActiveValue.asReadonly();
  /** True while the player holds the controls-help binding during gameplay. */
  public readonly controlsHelpHeld = signal(false);
  private readonly interactionMessages = new Subject<string>();
  public readonly interactionMessages$ = this.interactionMessages.asObservable();
  public readonly controllers = this.inputCoordinator.controllers;
  public readonly selectedController = this.inputCoordinator.selectedController;
  /** The controller family in the player's hands, or null while they use keyboard and mouse. */
  public readonly activeController = this.inputCoordinator.activeController;
  private readonly controllerAimValue = signal<ControllerAim | null>(null);
  /** The controller's cursor over the world and what its buttons do there. */
  public readonly controllerAim = this.controllerAimValue.asReadonly();
  public readonly capturingBinding = this.inputCoordinator.capturing;
  public readonly settings = inject(ControlSettingsService);
  public readonly graphicsPreferences = inject(GraphicsSettingsService);
  private readonly graphicsStatusValue = signal<GraphicsStatus>(
    resolveGraphicsSettings(defaultGraphicsSettings, 2048),
  );
  public readonly graphicsStatus = this.graphicsStatusValue.asReadonly();
  private readonly tickSubscriptions = new Set<() => void>();

  private frameSeconds = 0;
  /** Frames drawn with a world open since the page loaded. */
  public frameCount = 0;
  private graphicsCardName: string | null = null;
  private readonly failureValue = signal<unknown>(null);
  /** What caused the current error screen, with its original stack where there is one. */
  public readonly failure = this.failureValue.asReadonly();
  private sceneError: unknown;
  private retainingRendererSession = false;

  constructor() {
    effect(() => {
      const settings = this.graphicsPreferences.settings();
      this.graphicsStatusValue.set(
        this.renderer.configureGraphics(settings) ?? resolveGraphicsSettings(settings, 2048),
      );
    });
    effect(() => {
      const id = this.machineInspectionId();
      if (!id) return;
      if (
        this.machineDistance(id) === null ||
        this.currentSceneKey() !== 'Game' ||
        !!this.errorMessage()
      )
        this.closeMachineInspection();
    });
    effect(() => {
      const id = this.locatedValue();
      if (!id) return;
      const distance = this.machineDistance(id);
      // Arriving within reach, or the building disappearing, ends the search.
      if (distance === null || distance <= OPENING_SETTINGS.reach + 1e-9)
        untracked(() => this.locatedValue.set(null));
    });
    effect(() => {
      // Read even while unmounted so later preference changes remain observed.
      const profile = this.settings.profile();
      this.inputCoordinator.updateBindings(profile);
    });
    const failures = this.sessions.failures$.subscribe((error) => {
      if (this.disposed) return;
      this.reportFailure('simulation', error);
      this.stateValue.set({
        phase: 'error',
        sceneKey: 'Game',
        errorMessage: simulationFailure(error),
      });
      this.loadingValue.set(null);
      this.pendingScene = undefined;
      this.client?.setInputEnabled(false);
      this.updateInputContext();
    });
    inject(DestroyRef).onDestroy(() => {
      this.disposed = true;
      this.unmount();
      failures.unsubscribe();
      this.deconstruction.dispose();
      this.interactionMessages.complete();
      this.sessions.destroy();
      this.resources.dispose();
    });
  }

  public mount(host: HTMLElement): void {
    if (this.resources.configure(host.ownerDocument.baseURI)) this.preloadStarted = false;
    if (this.disposed || (this.host === host && (this.client || this.isLoading()))) return;
    this.unmount();
    const generation = this.renderer.begin(host);
    this.stateValue.set({ phase: 'loading', sceneKey: null, errorMessage: null });
    this.loadingValue.set({ task: 'Loading 3D renderer…', progress: null });
    this.cancelPaint = this.afterPaint(() => {
      if (generation !== this.generation || this.disposed) return;
      this.uiImages.loadKit();
      try {
        void this.loadClient().then(
          (factory) => {
            if (generation !== this.generation || this.disposed || this.host !== host) return;
            this.loadingValue.set({ task: 'Starting 3D renderer…', progress: null });
            this.mountClient(host, generation, factory);
          },
          (error: unknown) => this.mountFailed(host, generation, error),
        );
      } catch (error) {
        this.mountFailed(host, generation, error);
      }
    });
  }

  private mountClient(host: HTMLElement, generation: number, factory: GameClientFactory): void {
    try {
      const options: GameClientOptions = {
        resources: this.resources,
        onMenuReady: () => {
          // Earlier, these would share the connection with the menu's own files and hold it back.
          this.uiImages.loadItems();
          this.preloadMenu(generation);
        },
        onError: (error) => (this.sceneError = error),
        bindings: this.settings.profile(),
        graphicsSettings: this.graphicsPreferences.settings(),
        developerFixture: !!environment.dev,
        debugDrawSettings: this.debugDrawSettings(),
        guidance: this.worldGuidance,
        located: this.locatedMachine,
        actions: {
          dispatch: (frame) => {
            if (this.saveHolds && (!this.saveConfirmationInputs || frame.context !== 'ui')) return;
            if (generation !== this.generation) return;
            const help = frame.states['controlsHelp'];
            this.controlsHelpHeld.set(
              frame.context === 'gameplay' &&
                this.gameplayAllowed() &&
                help?.kind === 'button' &&
                help.held,
            );
            if (frame.context === 'gameplay' && !this.gameplayAllowed()) return;
            const revision = this.inputCoordinator.revision;
            this.gameplayActions.apply(frame);
            this.inputCoordinator.dispatch(
              frame,
              () => generation === this.generation && revision === this.inputCoordinator.revision,
            );
          },
        },
        session: {
          suspend: () => {
            if (this.saveHolds) return;
            if (generation === this.generation) this.session?.setPaused(true);
          },
          initialize: (definition) => {
            if (generation !== this.generation) return Promise.resolve();
            if (!this.session || this.session.failed || this.definition?.id !== definition.id) {
              this.inspector.clear();
            }
            return this.sessions.initialize(definition);
          },
          registerCompletedTickHandler: (handler, order) => {
            const session = this.session;
            if (generation !== this.generation || !session) return () => undefined;
            const remove = session.registerCompletedTickHandler((context) => {
              if (
                generation === this.generation &&
                this.session === session &&
                this.gameplayAllowed()
              )
                handler(context);
            }, order);

            const unsubscribe = () => {
              remove();
              this.tickSubscriptions.delete(unsubscribe);
            };

            this.tickSubscriptions.add(unsubscribe);
            return unsubscribe;
          },
          frame: (seconds, movement, sprint, active, simulationActive = active) => {
            if (!this.session) throw new Error('The world is not initialized.');
            this.frameCount++;
            if (this.saveHolds) return this.sessions.pin(this.session.readView());
            if (generation !== this.generation) return this.session.readView();
            if (this.session.failed) {
              if (active) throw this.session.error;
              return this.session.readView();
            }
            const canAdvance = simulationActive && this.simulationAllowed();
            this.session.setPaused(!canAdvance);
            this.session.setMovement(
              canAdvance && active && !this.inputCoordinator.uiFocused ? movement : { x: 0, z: 0 },
              sprint,
            );
            this.frameSeconds = seconds;
            const view = this.session.readView();
            return this.sessions.pin(view);
          },
          completeFrame: () => {
            if (this.saveHolds) return;
            const session = this.session;
            if (!session || generation !== this.generation) return;
            const revision = this.inputCoordinator.revision;
            const activityRevision = session.activityRevision;
            session.flushCompleted();
            if (
              generation === this.generation &&
              this.session === session &&
              revision === this.inputCoordinator.revision &&
              activityRevision === session.activityRevision &&
              this.simulationAllowed()
            )
              session.advance(this.frameSeconds);
            this.frameSeconds = 0;
          },
          isSimulationActive: () => !this.saveHolds && this.simulationAllowed(),
        },
        vehicles: {
          enter: (target) => {
            if (generation === this.generation && this.gameplayAllowed())
              this.command({ type: 'vehicle-enter', target });
          },
          exit: () => {
            if (generation === this.generation && this.gameplayAllowed())
              this.command({ type: 'vehicle-exit' });
          },
          recover: (target) => {
            if (generation === this.generation && this.gameplayAllowed())
              this.command({ type: 'vehicle-recover', target });
          },
        },
        salvage: {
          start: (target) => {
            if (generation !== this.generation || !this.gameplayAllowed()) return;
            this.gameplayActions.holdSalvage();
            this.command({ type: 'salvage', target });
          },
        },
        deconstruction: {
          remove: (target) => {
            if (generation === this.generation && this.gameplayAllowed())
              this.deconstruction.remove(target);
          },
        },
        placement: {
          current: () => this.placement.current(),
          place: (...site) => {
            if (generation === this.generation && this.gameplayAllowed())
              this.placement.place(...site);
          },
          preview: (...site) =>
            generation === this.generation
              ? this.placement.preview(...site)
              : { valid: false, reason: 'unavailable', cells: [] },
        },
      };

      const onDebugDrawStatus = (status: DebugDrawStatus) => {
        if (generation === this.generation) this.debugDrawStatusValue.set(status);
      };

      this.sessionBridge = options.session;
      const client = this.renderer.create(factory, options);
      if (this.disposed || generation !== this.generation) {
        client.destroy();
        return;
      }
      this.graphicsStatusValue.set(client.setGraphicsSettings(this.graphicsPreferences.settings()));
      const unsubscribe = this.renderer.connect({
        loading: (status) => {
          // Lifecycle readiness owns dismissal, including a pause before the first frame.
          if (status && this.isBusy()) this.loadingValue.set(status);
        },
        state: (state) => {
          if (generation === this.generation && this.client === client) {
            if (
              this.pendingScene &&
              state.sceneKey !== this.pendingScene &&
              state.phase !== 'error'
            )
              return;
            this.inputCoordinator.invalidate();
            // A failed simulation has already been reported with its own stack.
            if (state.phase === 'error' && !this.session?.failed)
              this.reportFailure(
                'scene',
                this.sceneError ?? new Error(state.errorMessage ?? 'The scene failed'),
              );
            this.sceneError = undefined;
            this.stateValue.set(
              this.session?.failed && state.sceneKey === 'Game'
                ? {
                    phase: 'error',
                    sceneKey: 'Game',
                    errorMessage: simulationFailure(this.session.error),
                  }
                : state,
            );
            if (this.state().phase === 'ready' || this.state().phase === 'error') {
              this.loadingValue.set(null);
              this.pendingScene = undefined;
            } else if (state.phase === 'loading' && !this.isBusy()) {
              this.loadingValue.set({ task: 'Loading scene…', progress: null });
            }
            if (state.phase !== 'ready' || state.sceneKey !== 'Game') this.session?.setPaused(true);
            this.updateInputContext();
          }
        },
        selection: (selection) => {
          if (generation === this.generation) this.inspector.select(selection);
        },
        debugDrawStatus: onDebugDrawStatus,
        freeCamActive: (active) => {
          if (generation === this.generation) this.freeCamActiveValue.set(active);
        },
        placementFeedback: (feedback) => this.placement.setFeedback(feedback),
        deconstructionFeedback: (feedback) => this.deconstruction.setFeedback(feedback),
        controllerAim: (aim) => this.controllerAimValue.set(aim),
      });

      if (generation === this.generation && this.client === client) this.unsubscribe = unsubscribe;
      else {
        unsubscribe();
        return;
      }
      client.setInputEnabled(this.inputCoordinator.enabledRequested);
      if (generation !== this.generation || this.client !== client) return;
      this.inputCoordinator.attach(client.input);
      this.updateInputContext();
    } catch (error) {
      this.mountFailed(host, generation, error);
    }
  }

  /** The graphics card the browser names, kept after a failure closes the renderer. */
  public graphicsCard(): string | null {
    return (this.graphicsCardName = this.client?.graphicsCard?.() ?? this.graphicsCardName);
  }

  private reportFailure(stage: FailureStage, error: unknown): void {
    this.failureValue.set(error);
    this.analytics.capture('game_failed', { stage });
    this.analytics.captureError(error);
  }

  private mountFailed(host: HTMLElement, generation: number, error: unknown): void {
    if (generation !== this.generation || this.disposed) return;
    // An open game would be lost, so only the way to the main menu reloads.
    if (!this.session && this.reloadForMissingFile(error)) return;
    this.reportFailure('renderer', error);
    this.unmount();
    console.error(error);
    if (this.disposed) return;
    this.renderer.begin(host);
    this.stateValue.set({
      phase: 'error',
      sceneKey: null,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  }

  public unmount(): void {
    this.cancelPreloadPaint?.();
    this.cancelPreloadPaint = undefined;
    if (!this.host && !this.client) return;
    this.cancelPaint?.();
    this.cancelPaint = undefined;
    this.pendingScene = undefined;
    this.loadingValue.set(null);
    this.closeMachineInspection();
    this.openingUi.reset();
    this.renderer.invalidate();
    this.inputCoordinator.invalidate();
    for (const unsubscribe of this.tickSubscriptions) unsubscribe();
    this.inspector.clear();
    this.locatedValue.set(null);
    this.placement.setFeedback(null);
    this.controllerAimValue.set(null);
    this.deconstruction.reset();
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = undefined;
    this.inputCoordinator.detach();
    this.debugDrawStatusValue.set({ available: false, categories: [] });
    this.freeCamActiveValue.set(false);
    this.session?.clearInput();
    this.session?.setPaused(true);
    unsubscribe?.();
    try {
      this.renderer.unmount();
    } finally {
      if (!this.retainingRendererSession) {
        this.sessions.disposeWorld();
      }
      this.stateValue.set({ phase: 'stopped', sceneKey: null, errorMessage: null });
    }
  }

  private preloadMenu(generation: number): void {
    if (this.preloadStarted || this.cancelPreloadPaint) return;
    this.cancelPreloadPaint = this.afterPaint(() => {
      this.cancelPreloadPaint = undefined;
      if (
        this.preloadStarted ||
        this.disposed ||
        generation !== this.generation ||
        this.currentSceneKey() !== 'MainMenu' ||
        !this.host ||
        this.host.ownerDocument.hidden ||
        this.session
      )
        return;
      this.preloadStarted = true;
      this.resources.preload();
      this.sessions.prewarm();
    });
  }

  public setScene(key: SceneKey): void {
    if (!this.client || !this.isReady()) return;
    if (key === this.currentSceneKey()) return;
    this.closeMachineInspection();
    this.inputCoordinator.invalidate();
    this.session?.setPaused(true);
    this.pendingScene = key;
    this.stateValue.set({ phase: 'loading', sceneKey: key, errorMessage: null });
    this.loadingValue.set({
      task: key === 'Game' ? 'Loading game scene…' : 'Loading main menu…',
      progress: null,
    });
    this.updateInputContext();
    const client = this.client;
    const generation = this.generation;
    this.cancelPaint?.();
    this.cancelPaint = this.afterPaint(() => {
      if (generation !== this.generation || this.client !== client || this.pendingScene !== key)
        return;
      try {
        client.setScene(key);
      } catch (error) {
        this.reportFailure('scene', error);
        this.pendingScene = undefined;
        this.loadingValue.set(null);
        this.stateValue.set({
          phase: 'error',
          sceneKey: key,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
      }
    });
  }

  public setInputEnabled(on: boolean) {
    this.inputCoordinator.invalidate();
    this.inputCoordinator.requestEnabled(on);
    if (!on) this.session?.setPaused(true);
    if (!this.client) return;
    try {
      this.client.setInputEnabled(on);
      this.updateInputContext();
    } catch (error) {
      this.reportFailure('renderer', error);
      this.stateValue.set({
        phase: 'error',
        sceneKey: this.state().sceneKey,
        errorMessage: error instanceof Error ? error.message : String(error),
      });
    }
  }

  public retry(): void {
    const host = this.host;
    if (!host || this.state().phase !== 'error' || this.disposed) return;
    this.retainingRendererSession = !!this.session && !this.session.failed;
    try {
      this.unmount();
      this.mount(host);
    } finally {
      this.retainingRendererSession = false;
    }
  }

  public setDebugDrawEnabled(enabled: boolean): void {
    if (!environment.dev) return;
    this.debugDrawSettingsValue.update((settings) => ({ ...settings, enabled }));
    this.renderer.configureDebug(this.debugDrawSettings());
  }

  public toggleFreeCam(): void {
    if (!environment.dev || this.currentSceneKey() !== 'Game') return;
    if (!this.freeCamActive() && !this.isReady()) return;
    this.requestWorkExit(() => this.client?.toggleFreeCam());
  }

  public setDebugDrawCategory(category: string, enabled: boolean): void {
    if (!environment.dev) return;
    this.debugDrawSettingsValue.update((settings) => ({
      ...settings,
      disabledCategories: enabled
        ? settings.disabledCategories.filter((item) => item !== category)
        : [...new Set([...settings.disabledCategories, category])],
    }));
    this.renderer.configureDebug(this.debugDrawSettings());
  }

  public subscribeActions(listener: (frame: ActionFrame) => void): () => void {
    return this.inputCoordinator.subscribe(listener);
  }

  public setUiFocused(focused: boolean): void {
    if (focused === this.inputCoordinator.uiFocused) return;
    if (!focused && this.world()?.opening?.state.handcraft) {
      this.requestWorkExit(() => this.focusViewportNow());
      return;
    }
    this.inputCoordinator.invalidate();
    this.inputCoordinator.setUiFocused(focused);
    if (focused) {
      this.session?.setMovement({ x: 0, z: 0 });
      this.command({ type: 'salvage', target: null });
    }
    this.updateInputContext();
  }

  private updateInputContext(): void {
    this.inputCoordinator.setContext(
      this.saveHolds > 0 && !this.saveConfirmationInputs
        ? null
        : this.saveConfirmationInputs
          ? 'ui'
          : !this.inputCoordinator.enabledRequested ||
              this.inputCoordinator.uiFocused ||
              this.fieldKitOpen() ||
              this.currentSceneKey() !== 'Game' ||
              this.state().phase !== 'ready'
            ? 'ui'
            : 'gameplay',
    );
  }

  public focusViewport(): void {
    this.requestWorkExit(() => this.focusViewportNow());
  }

  private focusViewportNow(): void {
    this.command({ type: 'handcraft-ui', visible: false });
    this.inputCoordinator.invalidate();
    this.inputCoordinator.setUiFocused(false);
    this.updateInputContext();
    this.inputCoordinator.focus();
  }

  private gameplayAllowed(): boolean {
    return (
      !this.saveHolds &&
      this.inputCoordinator.enabledRequested &&
      !this.inputCoordinator.uiFocused &&
      !this.fieldKitOpen() &&
      !this.capturingBinding() &&
      this.isReady() &&
      this.currentSceneKey() === 'Game'
    );
  }

  private simulationAllowed(): boolean {
    return (
      this.inputCoordinator.enabledRequested &&
      !this.capturingBinding() &&
      this.isReady() &&
      this.currentSceneKey() === 'Game'
    );
  }

  public command(command: WorldCommand): import('@contracts/session-event').CommandSubmission {
    if (this.saveHolds || !this.simulationAllowed() || !this.session)
      return { status: 'unavailable' };
    this.session.setPaused(false);
    const sequence = this.session.enqueue(command);
    return sequence === null
      ? { status: 'unavailable' }
      : { status: 'queued', sequence, generation: this.session.generation };
  }

  public selectPlaceable(slot: number, returnToWorld = true): void {
    this.command({ type: 'toolbar-select', slot });
    if (returnToWorld) this.focusViewport();
  }

  public salvageNearby(): void {
    this.openingUi.salvageNearby();
  }

  /** Inspect a building the player can see; its controls stay locked until they are in reach. */
  public openMachineInspection(id: string): void {
    if (!this.gameplayAllowed() || this.machineDistance(id) === null) return;
    if (!this.machineOnScreen(id)) {
      this.interactionMessages.next('Bring this machine into view to inspect it.');
      return;
    }
    this.inspector.open(id);
  }

  /** Whether the world camera currently shows the building. */
  public machineOnScreen(id: string): boolean {
    return this.client?.isBuildingOnScreen(id) ?? false;
  }

  /**
   * Metres from the player to the nearest cell of a placed building, or to the chassis edge of a
   * vehicle (zero for the one being driven), or null if unknown.
   */
  public machineDistance(id: string): number | null {
    return this.inspector.distance(id);
  }

  /** Metres from the player to the nearest part of a deposit. */
  public depositDistance(deposit: DepositView): number {
    const world = this.world();
    return world && this.definition
      ? depositDistance(this.definition.grid, deposit, world.player.position)
      : Infinity;
  }

  /** Mark a building in the world until the player reaches it; null or the same ID clears it. */
  public locateMachine(id: string | null): void {
    const next = id === this.locatedValue() ? null : id;
    this.locatedValue.set(next);
    if (next) this.focusViewport();
  }

  public closeMachineInspection(): void {
    this.inspector.close();
  }

  public toggleFieldKit(): void {
    if (this.machineInspectionId()) return;
    this.openingUi.toggleFieldKit();
  }

  public requestWorkExit(continuation: () => void): void {
    this.openingUi.requestWorkExit(continuation);
  }

  public resolveWorkExit(cancel: boolean): void {
    this.openingUi.resolveWorkExit(cancel);
  }

  /** Answer the working-machine warning: remove it, or keep it running. */
  public resolveDeconstruction(remove: boolean): void {
    this.deconstruction.resolve(remove);
  }

  public selectController(id: string | null): void {
    this.inputCoordinator.selectController(id);
  }

  public captureBinding(listener: (control: ButtonControl) => void): () => void {
    return this.inputCoordinator.captureBinding(listener);
  }

  public handleUiKeyboard(input: UiKeyInput): boolean {
    return this.inputCoordinator.handleKeyboard(input);
  }

  public handleUiPointer(input: { button: number; down: boolean }): boolean {
    return this.inputCoordinator.handlePointer(input);
  }

  public saveBinding(): SaveBinding | null {
    this.world();
    const session = this.session,
      runId = this.runId();
    return session?.isReady && runId
      ? {
          runId,
          generation: session.generation,
          version: session.stateRevision,
          pending: session.hasPendingInput,
        }
      : null;
  }

  public canFocusCrafting(): boolean {
    return this.inputCoordinator.enabledRequested;
  }

  public holdForSave(): () => void {
    this.saveHolds++;
    this.frameSeconds = 0;
    const release = this.session?.hold();
    this.inputCoordinator.invalidate();
    this.updateInputContext();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.saveHolds--;
      this.frameSeconds = 0;
      this.inputCoordinator.invalidate();
      this.updateInputContext();
      release?.();
      if (!this.saveHolds) this.focusPreparedWorld();
    };
  }

  /** Keep authority held while allowing the top save dialog to receive UI-only actions. */
  public holdForSaveConfirmation(): () => void {
    const release = this.holdForSave();
    this.saveConfirmationInputs++;
    this.inputCoordinator.invalidate();
    this.updateInputContext();
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      this.saveConfirmationInputs--;
      this.inputCoordinator.invalidate();
      this.updateInputContext();
      release();
    };
  }

  /** Resolves as soon as the world is copied. Play goes on while the copy is packed. */
  public async captureForSave(): Promise<SaveCapture> {
    const session = this.session;
    if (!session?.isReady) throw new Error('No ready game to save.');
    if (session.readView().buildings.some((building) => building.buildingId === 'test-building'))
      throw new Error('Remove development test buildings before saving this world.');
    const { packed } = await session.save();
    // Whoever takes the copy may still give up before waiting for it.
    void packed.catch(() => undefined);
    const boundary = this.saveBinding();
    if (this.session !== session || this.disposed || !boundary)
      throw new Error('The game changed while saving.');
    return { boundary, packed };
  }

  public async replaceForSave(
    save: SaveSnapshot | null,
    stageUi: () => Promise<void>,
  ): Promise<SaveReplacementResult> {
    const client = this.client,
      bridge = this.sessionBridge,
      generation = this.generation;
    if (!client || !bridge || !this.isReady())
      throw new Error('Wait for the viewport to be ready before loading.');
    // Selection owns startup from this point, even if the menu's paint callback
    // has not run yet. Continue must not race it into creating another idle port.
    this.cancelPreloadPaint?.();
    this.cancelPreloadPaint = undefined;
    this.preloadStarted = true;
    this.resources.preload();
    this.sessions.prewarm();
    if (!save && !this.session) {
      const ready = firstValueFrom(
        client.state$.pipe(
          filter(
            (state) =>
              (state.sceneKey === 'Game' && state.phase === 'ready') ||
              ['error', 'stopped'].includes(state.phase),
          ),
        ),
      );
      this.setScene('Game');
      const state = await ready;
      if (state.phase !== 'ready') throw new Error('The new game could not be prepared.');
      return { removedResearch: [] };
    }
    if (!client.prepareWorld) throw new Error('The viewport cannot prepare a restored world.');
    const release = this.holdForSave();
    let candidate: import('../../../session/game-session').GameSession | undefined;
    let presentation: import('@game/client-api').PreparedWorld | undefined;
    const previousKit = this.fieldKitOpen();
    let committed = false;
    let cancelled = false;
    try {
      await this.session?.settled();
      const definition = await this.resources.definition(true);
      if (save) assertSavedMap(save.mapKey, definition);
      const ready = this.sessions
        .prepare(definition, save)
        .catch((error: unknown) => {
          // The worker rebuilds and validates the whole save; its refusal means this
          // version cannot play the revision, not that the page failed.
          throw save && !cancelled && !this.disposed ? new SaveIncompatibleError(error) : error;
        })
        .then((value) => {
          if (cancelled || this.disposed || generation !== this.generation) {
            value.dispose();
            throw new Error('The game changed while preparing its simulation.');
          }
          candidate = value;
        });
      const stageBridge: WorldSessionBridge = {
        ...bridge,
        initialize: async () => undefined,
        registerCompletedTickHandler: (handler, order) =>
          candidate!.registerCompletedTickHandler(handler, order),
        frame: (...args) => (committed ? bridge.frame(...args) : candidate!.readView()),
        completeFrame: () => {
          if (committed) bridge.completeFrame();
        },
        suspend: () => {
          if (committed) bridge.suspend();
        },
        isSimulationActive: () => committed && bridge.isSimulationActive(),
      };
      const rendering = client.prepareWorld(definition, stageBridge, ready).then((value) => {
        if (cancelled || this.disposed || generation !== this.generation) {
          value.dispose();
          throw new Error('The viewport changed while preparing game assets.');
        }
        return value;
      });
      [, presentation] = await Promise.all([ready, rendering]);
      if (this.disposed || generation !== this.generation || this.client !== client)
        throw new Error('The viewport changed while loading.');
      const staged = candidate!;
      const originalQueue =
        (save ? savedPlayer(save.world).opening?.researchQueue : undefined) ?? [];
      const restoredQueue = staged.readView().opening?.state.researchQueue ?? [];
      const removedResearch = originalQueue.filter((id) => !restoredQueue.includes(id));
      const craft = !!staged.readView().opening?.state.handcraft;
      this.savePreview.set(staged.readView());
      this.openingUi.restoreCrafting(craft);
      this.restoreValue.update((value) => value + 1);
      await stageUi();
      if (this.disposed || generation !== this.generation || this.client !== client)
        throw new Error('The viewport changed while preparing the crafting panel.');
      // Both prepared owners are ready; no asynchronous work crosses this commit boundary.
      this.closeMachineInspection();
      presentation.commit();
      if (this.disposed || generation !== this.generation || this.client !== client)
        throw new Error('The viewport changed while committing the saved world.');
      this.inspector.clear();
      this.placement.setFeedback(null);
      this.deconstruction.reset();
      this.sessions.commit(staged, save?.runId ?? crypto.randomUUID());
      this.savePreview.set(null);
      this.inputCoordinator.setUiFocused(craft);
      committed = true;
      this.updateInputContext();
      this.pendingSaveFocus = { session: staged, craft };
      return { removedResearch };
    } catch (error) {
      cancelled = true;
      if (!committed) {
        this.savePreview.set(null);
        presentation?.dispose();
        candidate?.dispose();
        this.openingUi.restoreCrafting(previousKit);
      }
      throw error;
    } finally {
      release();
    }
  }

  /** Gameplay/native preflight without changing active simulation or presentation ownership. */
  public async validateForSave(save: SaveSnapshot): Promise<void> {
    const definition = await this.resources.definition(true);
    assertSavedMap(save.mapKey, definition);
    const candidate = await this.sessions
      .prepare(definition, save, 'validation')
      .catch((error: unknown) => {
        throw this.disposed ? error : new SaveIncompatibleError(error);
      });
    candidate.dispose();
    if (this.disposed) throw new Error('The game page closed during backup validation.');
  }

  private focusPreparedWorld(): void {
    const pending = this.pendingSaveFocus;
    this.pendingSaveFocus = undefined;
    if (!pending || this.disposed || !this.inputCoordinator.enabledRequested) return;
    afterNextRender(
      () => {
        if (
          this.session !== pending.session ||
          !this.isReady() ||
          !this.inputCoordinator.enabledRequested ||
          this.saveHolds
        )
          return;
        if (pending.craft)
          this.host?.ownerDocument.querySelector<HTMLElement>('[data-kit-heading]')?.focus();
        else this.inputCoordinator.focus();
      },
      { injector: this.injector },
    );
  }
}
