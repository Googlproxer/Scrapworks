import type { AssetContainer } from '@babylonjs/core/assetContainer';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Scene } from '@babylonjs/core/scene';
import type { GameClient, GameClientOptions } from './client-api';
import type {
  ControllerAim,
  GameInputPort,
  WorldSelection,
  DeconstructionFeedback,
  PlacementFeedback,
  InspectorState,
} from '@contracts/game-client';
import type { DebugDrawStatus } from '@contracts/debug-draw';
import { isValidSceneKey, type GameState, type SceneKey } from '@contracts/game-state';
import { assertWorldDefinition, type WorldDefinition } from '@contracts/world';
import {
  BehaviorSubject,
  defer,
  filter,
  fromEvent,
  fromEventPattern,
  merge,
  of,
  Subscription,
} from 'rxjs';
import { loadEditorScene } from './assets/load-editor-scene';
import { loadCharacter, type CharacterLoader } from './assets/load-character';
import { InputManager } from './input/input-manager';
import { VirtualCursor } from './input/virtual-cursor';
import { BrowserActivity } from './lifecycle/browser-activity';
import { fromBabylonObservable } from './lifecycle/from-babylon-observable';
import { FrameClock } from './timing/frame-clock';
import { FreeCam } from './debug/free-cam';
import { loadInspector } from './debug/inspector-loader';
import { SceneInspector, type InspectorLoader } from './debug/scene-inspector';
import type { Context } from '@contracts/input';
import { WorldScene } from './views/world-scene';
import { FrameOwnershipChanged } from './views/world-frame';
import type { DebugDrawSettings } from '@contracts/debug-draw';
import { debugDrawForScene } from './debug/draw/debug-draw';
import type { SceneDebugDraw } from './debug/draw/types';
import { loadingProgress, type LoadingStatus } from '@contracts/loading';
import {
  defaultGraphicsSettings,
  resolveGraphicsSettings,
  validateGraphicsSettings,
  type GraphicsSettings,
  type GraphicsStatus,
} from '@contracts/graphics';

export class BabylonGameClient implements GameClient {
  private readonly loadingSource = new BehaviorSubject<LoadingStatus | null>({
    task: 'Starting 3D renderer…',
    progress: null,
  });
  public readonly loading$ = this.loadingSource.asObservable();
  private readonly selectionSource = new BehaviorSubject<WorldSelection>(null);
  private readonly placementSource = new BehaviorSubject<PlacementFeedback | null>(null);
  private readonly deconstructionSource = new BehaviorSubject<DeconstructionFeedback | null>(null);
  private readonly controllerAimSource = new BehaviorSubject<ControllerAim | null>(null);
  private readonly inspectorSource = new BehaviorSubject<InspectorState>({
    phase: 'closed',
    errorMessage: null,
  });
  private readonly debugSource = new BehaviorSubject<DebugDrawStatus>({
    available: false,
    categories: [],
  });
  private readonly freeCamSource = new BehaviorSubject(false);
  public readonly selection$ = this.selectionSource.asObservable();
  public readonly placementFeedback$ = this.placementSource.asObservable();
  public readonly deconstructionFeedback$ = this.deconstructionSource.asObservable();
  public readonly controllerAim$ = this.controllerAimSource.asObservable();
  public readonly inspectorState$ = this.inspectorSource.asObservable();
  public readonly debugDrawStatus$ = this.debugSource.asObservable();
  public readonly freeCamActive$ = this.freeCamSource.asObservable();
  private readonly stateSubject = new BehaviorSubject<GameState>({
    phase: 'loading',
    sceneKey: null,
    errorMessage: null,
  });
  public readonly state$ = defer(() =>
    this.destroyed ? of(this.stateSubject.value) : this.stateSubject.asObservable(),
  );
  private readonly clock = new FrameClock();
  private readonly canvas: HTMLCanvasElement;
  private readonly ownerDocument: Document;
  private readonly ownerWindow: Window;
  private engine!: Engine;
  private inputManager!: InputManager;
  private browserActivity!: BrowserActivity;
  private currentScene?: Scene;
  private currentAssets?: AssetContainer;
  private world?: WorldScene;
  private freeCam?: FreeCam;
  private graphicsSettings: GraphicsSettings = defaultGraphicsSettings;
  private graphicsStatus: GraphicsStatus = { shadows: 'medium', renderScale: 100, notice: null };
  private sceneDebug?: SceneDebugDraw;
  private unsubscribeDebug?: () => void;
  private debugSettings: DebugDrawSettings = { enabled: false, disabledCategories: [] };
  private definition?: WorldDefinition;
  private worldAbort?: AbortController;
  private transition = 0;
  private destroyed = false;
  private scenePrepared = false;
  private hostHasSize = false;
  private contextLost = false;
  private suspendingWorld = false;
  private recoveryFrame?: number;
  private readonly subscriptions = new Subscription();
  private readonly pendingSceneDisposals = new Set<Promise<void>>();
  private pointer?: { x: number; y: number };
  private readonly cursor = new VirtualCursor();
  private requestedInputContext: Context | null = 'ui';
  private readonly inspector = new SceneInspector(
    () => this.inspectorLoader(),
    (state) => {
      this.inputManager?.setContext(this.inspectorActive ? null : this.requestedInputContext);
      if (this.inspectorActive) this.suspendWorld();
      this.inspectorSource.next(state);
      if (this.inputManager) this.attachCamera();
    },
  );
  public readonly input: GameInputPort;

  private get inspectorActive(): boolean {
    return ['loading', 'open'].includes(this.inspector.state.phase);
  }

  public get hasError(): boolean {
    return this.stateSubject.value.phase === 'error';
  }

  public get currentKey(): SceneKey | null {
    return this.stateSubject.value.sceneKey;
  }

  public constructor(
    host: HTMLElement,
    private readonly loadSceneFn = loadEditorScene,
    private readonly options: GameClientOptions,
    private readonly inspectorLoader: InspectorLoader = loadInspector,
    private readonly loadCharacterFn: CharacterLoader = loadCharacter,
  ) {
    this.ownerDocument = host.ownerDocument;
    this.graphicsSettings = validateGraphicsSettings(
      options.graphicsSettings ?? defaultGraphicsSettings,
    );
    this.debugSettings = options.debugDrawSettings ?? this.debugSettings;
    const ownerWindow = host.ownerDocument.defaultView;
    if (!ownerWindow) throw new Error('The viewport document has no window.');
    this.ownerWindow = ownerWindow;
    this.canvas = this.ownerDocument.createElement('canvas');
    this.canvas.tabIndex = 0;
    this.canvas.setAttribute('aria-label', 'Scrapworks 3D viewport');
    this.canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;';
    host.append(this.canvas);
    try {
      this.engine = new Engine(this.canvas, true);
      this.setGraphicsSettings(this.graphicsSettings);
      this.engine.canvasTabIndex = 0;
      this.browserActivity = new BrowserActivity(this.ownerDocument);
      this.inputManager = new InputManager(this.engine, options.bindings, this.ownerDocument);
      this.input = {
        setContext: (context) => {
          this.requestedInputContext = context;
          this.inputManager.setContext(this.inspectorActive ? null : context);
          if (context !== 'gameplay') this.suspendWorld();
        },
        updateBindings: (profile) => this.inputManager.updateBindings(profile),
        selectController: (id) => this.inputManager.selectController(id),
        subscribeControllers: (listener) => this.inputManager.subscribeControllers(listener),
        subscribeActiveController: (listener) =>
          this.inputManager.subscribeActiveController(listener),
        captureBinding: (listener) => this.inputManager.subscribeRawInput(listener),
        handleUiKeyboard: (event) => this.inputManager.handleUiKeyboard(event),
        handleUiPointer: (event) => this.inputManager.handleUiPointer(event),
        focus: () => this.canvas.focus(),
      };

      this.subscriptions.add(
        fromEvent(this.canvas, 'focus').subscribe(() => this.reconcileActivity()),
      );
      this.subscriptions.add(
        fromEvent(this.canvas, 'blur').subscribe(() => this.reconcileActivity()),
      );
      this.subscriptions.add(
        fromEvent<PointerEvent>(this.canvas, 'pointermove').subscribe((event) => {
          const rect = this.canvas.getBoundingClientRect();
          this.pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        }),
      );
      this.subscriptions.add(
        fromEvent<PointerEvent>(this.canvas, 'pointerdown').subscribe((event) => {
          this.inputManager.markPointerActivity();
          this.canvas.focus();
          const rect = this.canvas.getBoundingClientRect();
          this.pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        }),
      );
      // Menus sit outside the canvas, so the whole page says which device the player is using.
      this.subscriptions.add(
        merge(
          fromEvent<PointerEvent>(this.ownerDocument, 'pointerdown', { capture: true }),
          fromEvent<KeyboardEvent>(this.ownerDocument, 'keydown', { capture: true }),
        )
          // Controller navigation drives some widgets with synthetic keys.
          .pipe(filter((event) => event.isTrusted))
          .subscribe(() => this.inputManager.markPointerActivity()),
      );
      this.subscriptions.add(
        fromEvent<PointerEvent>(this.ownerDocument, 'pointermove', { capture: true }).subscribe(
          (event) => this.inputManager.markPointerMove(event.screenX, event.screenY),
        ),
      );
      this.subscriptions.add(
        fromEvent<MouseEvent>(this.canvas, 'contextmenu').subscribe((event) => {
          if (this.inputManager.enabled) event.preventDefault();
        }),
      );
      this.subscriptions.add(
        fromEvent(this.canvas, 'wheel').subscribe(() => this.inputManager.markPointerActivity()),
      );
      if (options.developerFixture)
        this.subscriptions.add(
          fromEvent<KeyboardEvent>(this.canvas, 'keydown', { capture: true }).subscribe((event) => {
            if (
              event.code !== 'F8' ||
              event.repeat ||
              (!this.freeCam && !this.inputManager.enabled)
            )
              return;
            event.preventDefault();
            this.toggleFreeCam();
          }),
        );
      let resizeSetupError: Error | undefined;
      this.subscriptions.add(
        fromEventPattern<void>(
          (emit) => {
            const observer = new ResizeObserver(() => emit());
            try {
              observer.observe(host);
            } catch (error) {
              observer.disconnect();
              throw error;
            }
            return observer;
          },
          (_emit, observer: ResizeObserver) => observer.disconnect(),
        ).subscribe({
          next: () => {
            if (this.destroyed) return;
            this.hostHasSize = host.clientWidth > 0 && host.clientHeight > 0;
            if (this.hostHasSize && !this.contextLost) this.engine.resize();
            this.reconcileActivity();
          },
          error: (error: unknown) => {
            resizeSetupError = error instanceof Error ? error : new Error(String(error));
          },
        }),
      );
      // RxJS turns source-registration throws into errors; retain constructor rollback.
      if (resizeSetupError) throw resizeSetupError;
      this.hostHasSize = host.clientWidth > 0 && host.clientHeight > 0;
      this.subscriptions.add(
        this.browserActivity.visibleObs.subscribe(() => this.reconcileActivity()),
      );
      this.subscriptions.add(this.inputManager.enabledObs.subscribe(() => this.attachCamera()));
      this.subscriptions.add(
        fromBabylonObservable(this.engine.onContextLostObservable).subscribe(() => {
          if (this.destroyed || this.contextLost) return;
          this.contextLost = true;
          ++this.transition;
          this.suspendWorld();
          this.inputManager.clear();
          this.reportError(
            new Error('Graphics context was lost. Choose Retry to restore the 3D viewport.'),
          );
          this.inputManager.setContext('ui');
          this.engine.stopRenderLoop(this.renderFrame);
          this.recoveryFrame = this.ownerWindow.requestAnimationFrame(this.recoveryTick);
        }),
      );
      this.engine.resize();
      this.engine.runRenderLoop(this.renderFrame);
      this.setScene('MainMenu');
    } catch (error) {
      this.destroyed = true;
      this.cleanup();
      this.stateSubject.complete();
      throw error;
    }
  }

  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    ++this.transition;
    this.cleanup();
    this.stateSubject.next({ phase: 'stopped', sceneKey: null, errorMessage: null });
    this.stateSubject.complete();
    this.selectionSource.complete();
    this.placementSource.complete();
    this.deconstructionSource.complete();
    this.controllerAimSource.complete();
    this.inspectorSource.complete();
    this.debugSource.complete();
    this.freeCamSource.complete();
    this.loadingSource.complete();
  }

  public setGraphicsSettings(value: GraphicsSettings): GraphicsStatus {
    if (this.destroyed) return this.graphicsStatus;
    const settings = validateGraphicsSettings(value);
    this.graphicsSettings = settings;
    this.engine.setHardwareScalingLevel(100 / settings.renderScale);
    this.world?.rendering.applySettings(settings);
    const effective = resolveGraphicsSettings(settings, this.engine.getCaps().maxTextureSize);
    this.graphicsStatus = {
      ...effective,
      notice:
        effective.notice ??
        (effective.shadows !== 'off' && this.engine.webGLVersion < 2
          ? 'Simplified shadow filtering is active on this device.'
          : null),
    };
    return this.graphicsStatus;
  }

  private cleanup(): void {
    if (this.recoveryFrame !== undefined) this.ownerWindow.cancelAnimationFrame(this.recoveryFrame);
    this.recoveryFrame = undefined;
    this.subscriptions.unsubscribe();
    this.engine?.stopRenderLoop(this.renderFrame);
    this.suspendWorld();
    this.disposeCurrentScene();
    this.inspector.dispose();
    this.inputManager?.dispose();
    this.browserActivity?.release();
    this.canvas.remove();
    // Inspector's React/service teardown must complete before its scene and engine disappear.
    // Everything that drives frames or accepts input has already stopped synchronously.
    if (this.pendingSceneDisposals.size) {
      const engine = this.engine;
      void Promise.allSettled([...this.pendingSceneDisposals]).then(() => engine?.dispose());
    } else this.engine?.dispose();
  }

  public setScene(key: SceneKey): void {
    if (this.destroyed || this.contextLost || !isValidSceneKey(key)) return;
    const state = this.stateSubject.value;
    if (state.sceneKey === key && ['loading', 'ready', 'paused'].includes(state.phase)) return;
    const transition = ++this.transition;
    this.suspendWorld();
    if (!this.isCurrentTransition(transition)) return;
    this.disposeCurrentScene();
    this.pointer = undefined;
    this.cursor.reset();
    this.selectionSource.next(null);
    this.placementSource.next(null);
    this.deconstructionSource.next(null);
    this.controllerAimSource.next(null);
    this.inputManager.clear();
    this.stateSubject.next({ phase: 'loading', sceneKey: key, errorMessage: null });
    this.reconcileActivity();
    if (this.isCurrentTransition(transition)) void this.loadScene(key, transition);
  }

  public setInputEnabled(on: boolean): void {
    this.inputManager.setEnabled(on);
    if (!on) this.suspendWorld();
    this.attachCamera();
  }

  /** Prepare assets, scripts and a real first frame while the existing scene remains owned. */
  public async prepareWorld(
    definition: WorldDefinition,
    session: import('@contracts/game-client').WorldSessionBridge,
    ready: Promise<void> = Promise.resolve(),
  ): Promise<import('./client-api').PreparedWorld> {
    const transition = this.transition;
    const scene = new Scene(this.engine);
    let assets: AssetContainer | undefined;
    let character: AssetContainer | undefined;
    let world: WorldScene | undefined;
    let committed = false;
    let cancelled = false;
    let loaded = false;
    let released = false;

    const release = () => {
      if (!cancelled || !loaded || released || committed) return;
      released = true;
      world?.dispose();
      character?.dispose();
      assets?.dispose();
      scene.dispose();
    };

    const dispose = () => {
      if (committed) return;
      cancelled = true;
      release();
    };

    const checkOwner = () => {
      if (
        cancelled ||
        !this.isCurrentTransition(transition) ||
        this.contextLost ||
        scene.isDisposed
      )
        throw new Error('The viewport changed while preparing the saved world.');
    };

    const loading = (async () => {
      this.reportLoading('Loading game scene…');
      checkOwner();
      assets = await this.loadSceneFn(scene, 'Game', (progress) => {
        if (!cancelled && this.isCurrentTransition(transition))
          this.reportLoading('Loading game scene…', progress);
      });
      checkOwner();
      assets.addAllToScene();
      this.reportLoading('Loading character…');
      checkOwner();
      const camera = scene.activeCamera;
      character = await this.loadCharacterAssets(scene, (progress) => {
        if (!cancelled && this.isCurrentTransition(transition))
          this.reportLoading('Loading character…', progress);
      });
      scene.activeCamera = camera;
      checkOwner();
    })();
    void loading.then(
      () => {
        loaded = true;
        release();
      },
      () => {
        loaded = true;
        dispose();
      },
    );

    try {
      await Promise.all([loading, ready]);
      checkOwner();
      const preparedCharacter = character!;
      character = undefined;
      world = await WorldScene.create(
        scene,
        definition,
        {
          session,
          placement: this.options.placement,
          deconstruction: this.options.deconstruction,
          vehicles: this.options.vehicles,
          salvage: this.options.salvage,
          guidance: this.options.guidance,
          located: this.options.located,
          developerFixture: this.options.developerFixture,
          graphicsSettings: this.graphicsSettings,
          selection: this.selectionSource,
          placementFeedback: this.placementSource,
          deconstructionFeedback: this.deconstructionSource,
          controllerAim: this.controllerAimSource,
        },
        async () => preparedCharacter,
      );
      checkOwner();
      await scene.whenReadyAsync();
      checkOwner();
      world.beginFrame(
        { context: null, revision: 0, states: {} },
        0,
        false,
        { x: 0, y: 0 },
        () => this.isCurrentTransition(transition),
        false,
      );
      try {
        scene.render();
      } finally {
        world.endFrame();
      }
      checkOwner();
      if (!world.initialized) throw new Error('Saved world presentation did not initialize.');
      return {
        commit: () => {
          checkOwner();
          const committedTransition = ++this.transition;
          this.disposeCurrentScene();
          this.currentScene = scene;
          this.currentAssets = assets;
          this.world = world;
          world?.rendering.applySettings(this.graphicsSettings);
          this.definition = definition;
          this.scenePrepared = true;
          this.pointer = undefined;
          this.cursor.reset();
          this.clock.reset();
          this.inputManager.clear();
          const debug = debugDrawForScene(scene);
          this.sceneDebug = debug;
          debug.configure(
            this.debugSettings,
            () => this.currentScene === scene && this.canRender(),
          );
          this.unsubscribeDebug = debug.subscribe((status) => this.debugSource.next(status));
          committed = true;
          this.selectionSource.next(null);
          this.placementSource.next(null);
          this.deconstructionSource.next(null);
          this.controllerAimSource.next(null);
          this.stateSubject.next({ phase: 'ready', sceneKey: 'Game', errorMessage: null });
          if (!this.isCurrentTransition(committedTransition)) return;
          this.loadingSource.next(null);
          this.reconcileActivity();
        },
        dispose,
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  public async toggleInspector(): Promise<void> {
    if (this.inspectorActive) {
      await this.inspector.close();
      return;
    }
    if (!this.canRender() || !this.currentScene) return;
    const host = this.canvas.parentElement;
    if (host) await this.inspector.toggle(this.currentScene, host);
  }

  public graphicsCard(): string | null {
    return this.engine?.getGlInfo().renderer ?? null;
  }

  public isBuildingOnScreen(id: string): boolean {
    return this.world?.isBuildingOnScreen(id) ?? false;
  }

  public toggleFreeCam(): void {
    const scene = this.currentScene;
    const orbit = this.world?.camera.camera;
    if (!this.options.developerFixture || !scene || !orbit || this.inspectorActive) return;
    if (this.freeCam) {
      this.stopFreeCam();
    } else {
      if (!this.canRender() || !this.world?.initialized) return;
      this.freeCam = new FreeCam(orbit, this.canvas);
      orbit.detachControl();
      scene.activeCamera = this.freeCam.camera;
    }
    this.inputManager.clear();
    this.canvas.focus({ preventScroll: true });
    this.attachCamera();
    this.freeCam?.lockPointer();
    this.freeCamSource.next(!!this.freeCam);
  }

  private stopFreeCam(): void {
    if (!this.freeCam) return;
    if (this.currentScene && this.world) this.currentScene.activeCamera = this.world.camera.camera;
    this.freeCam.dispose();
    this.freeCam = undefined;
  }

  public setDebugDrawSettings(settings: DebugDrawSettings): void {
    if (this.destroyed) return;
    this.debugSettings = {
      enabled: settings.enabled,
      disabledCategories: [...settings.disabledCategories],
    };
    const scene = this.currentScene;
    const transition = this.transition;
    this.sceneDebug?.configure(
      this.debugSettings,
      () => this.isCurrentTransition(transition) && this.currentScene === scene && this.canRender(),
    );
  }

  private async loadScene(key: SceneKey, transition: number): Promise<void> {
    const scene = new Scene(this.engine);
    this.currentScene = scene;
    let character: AssetContainer | undefined;
    try {
      const debug = debugDrawForScene(scene);
      this.sceneDebug = debug;
      debug.configure(
        this.debugSettings,
        () =>
          this.isCurrentTransition(transition) && this.currentScene === scene && this.canRender(),
      );
      this.unsubscribeDebug = debug.subscribe((status) => {
        if (this.isCurrentTransition(transition)) this.debugSource.next(status);
      });
      const sceneTask = key === 'Game' ? 'Loading game scene…' : 'Loading main menu…';
      this.reportLoading(sceneTask);
      if (!this.isCurrentTransition(transition)) return;
      const sceneLoading = this.loadSceneFn(scene, key, (progress) => {
        if (this.isCurrentTransition(transition)) this.reportLoading(sceneTask, progress);
      });
      const presentation = sceneLoading.then(async (assets) => {
        if (!this.isCurrentTransition(transition)) {
          assets.dispose();
          return;
        }
        this.currentAssets = assets;
        assets.addAllToScene();
        if (key === 'Game') {
          this.reportLoading('Loading character…');
          if (!this.isCurrentTransition(transition)) return;
          const camera = scene.activeCamera;
          const loadedCharacter = await this.loadCharacterAssets(scene, (progress) => {
            if (this.isCurrentTransition(transition))
              this.reportLoading('Loading character…', progress);
          });
          if (!this.isCurrentTransition(transition)) {
            loadedCharacter.dispose();
            return;
          }
          character = loadedCharacter;
          scene.activeCamera = camera;
        }
      });
      const simulation =
        key === 'Game'
          ? Promise.resolve().then(async () => {
              this.reportLoading('Loading world data…');
              if (!this.isCurrentTransition(transition)) return;
              const definition = await this.loadDefinition();
              if (!this.isCurrentTransition(transition)) return;
              this.reportLoading('Starting simulation…');
              if (!this.isCurrentTransition(transition)) return;
              await this.options.session.initialize(definition);
              return definition;
            })
          : Promise.resolve(undefined);
      const [, definition] = await Promise.all([presentation, simulation]);
      if (!this.isCurrentTransition(transition)) {
        character?.dispose();
        return;
      }
      if (definition && character) {
        const preparedCharacter = character;
        character = undefined;
        const world = await WorldScene.create(
          scene,
          definition,
          {
            session: this.options.session,
            placement: this.options.placement,
            deconstruction: this.options.deconstruction,
            vehicles: this.options.vehicles,
            salvage: this.options.salvage,
            guidance: this.options.guidance,
            located: this.options.located,
            developerFixture: this.options.developerFixture,
            graphicsSettings: this.graphicsSettings,
            selection: this.selectionSource,
            placementFeedback: this.placementSource,
            deconstructionFeedback: this.deconstructionSource,
            controllerAim: this.controllerAimSource,
          },
          async () => preparedCharacter,
        );
        if (!this.isCurrentTransition(transition)) {
          world.dispose();
          return;
        }
        this.definition = definition;
        this.world = world;
      }
      this.reportLoading('Preparing scene…');
      if (!this.isCurrentTransition(transition)) return;
      await scene.whenReadyAsync();
      if (!this.isCurrentTransition(transition)) return;
      this.reportLoading('Drawing first frame…');
      if (!this.isCurrentTransition(transition)) return;
      this.scenePrepared = true;
      this.clock.reset();
      this.reconcileActivity();
    } catch (error) {
      character?.dispose();
      if (this.isCurrentTransition(transition)) this.reportError(error);
    }
  }

  private async loadDefinition(): Promise<WorldDefinition> {
    if (this.options.resources) return this.options.resources.definition(true);
    const abort = new AbortController();
    this.worldAbort = abort;
    const response = await fetch(new URL('scene/worlds/game.json', this.ownerDocument.baseURI), {
      signal: abort.signal,
    });
    if (!response.ok) throw new Error(`World definition failed to load (${response.status}).`);
    const definition: unknown = await response.json();
    assertWorldDefinition(definition);
    return definition;
  }

  private async loadCharacterAssets(
    scene: Scene,
    onProgress?: (value: number) => void,
  ): Promise<AssetContainer> {
    const resources = this.options.resources;
    const source = await resources?.character();
    if (scene.isDisposed) throw new Error('Character owner was disposed.');
    try {
      const character = await this.loadCharacterFn(scene, onProgress, source);
      if (scene.isDisposed) {
        character.dispose();
        throw new Error('Character owner was disposed.');
      }
      return character;
    } catch (error) {
      if (!scene.isDisposed) resources?.invalidateCharacter();
      throw error;
    }
  }

  private isCurrentTransition(transition: number): boolean {
    return !this.destroyed && this.transition === transition;
  }

  private reportLoading(task: string, progress?: number): void {
    if (this.destroyed || this.hasError) return;
    const previous = this.loadingSource.value;
    this.loadingSource.next({
      task,
      progress:
        progress === undefined
          ? null
          : loadingProgress(previous?.task === task ? previous.progress : null, progress),
    });
  }

  private canRender(): boolean {
    return (
      !!this.currentScene &&
      this.scenePrepared &&
      this.hostHasSize &&
      this.browserActivity.isVisible &&
      !this.destroyed &&
      !this.hasError &&
      !this.contextLost
    );
  }

  private reconcileActivity(): void {
    if (!this.inputManager) return;
    const eligible =
      this.scenePrepared &&
      this.currentKey === 'Game' &&
      this.hostHasSize &&
      this.ownerDocument.activeElement === this.canvas &&
      !this.destroyed &&
      !this.hasError;
    this.inputManager.setViewportActive(eligible);
    this.attachCamera();
    if (!this.canRender()) {
      this.suspendWorld();
      if (this.scenePrepared && !this.hasError && !this.destroyed) {
        const state = this.stateSubject.value;
        if (state.phase !== 'paused') this.stateSubject.next({ ...state, phase: 'paused' });
      }
    }
  }

  private attachCamera(): void {
    const active = this.canRender() && this.inputManager.enabled;
    if (this.freeCam) {
      this.freeCam.setInputActive(active);
      return;
    }
    const camera = this.currentScene?.activeCamera;
    if (!camera) return;
    if (active) {
      camera.inputs.removeByType('ArcRotateCameraKeyboardMoveInput');
      camera.attachControl(this.canvas, true);
    } else camera.detachControl();
  }

  private suspendWorld(): void {
    this.clock.reset();
    if (this.suspendingWorld) return;
    this.suspendingWorld = true;
    try {
      if (this.definition) this.options.session.suspend();
    } finally {
      this.suspendingWorld = false;
    }
  }

  private disposeCurrentScene(): void {
    this.scenePrepared = false;
    const wasFlying = !!this.freeCam;
    this.stopFreeCam();
    this.unsubscribeDebug?.();
    this.unsubscribeDebug = undefined;
    this.sceneDebug?.dispose();
    this.sceneDebug = undefined;
    const inspectorCleanup = this.inspector.close();
    this.worldAbort?.abort();
    this.worldAbort = undefined;
    const assets = this.currentAssets,
      scene = this.currentScene,
      world = this.world;
    this.currentAssets = undefined;
    this.currentScene = undefined;
    this.world = undefined;
    this.definition = undefined;

    const release = () => {
      world?.dispose();
      assets?.dispose();
      scene?.dispose();
    };

    if (inspectorCleanup) {
      const pending = inspectorCleanup.finally(release);
      this.pendingSceneDisposals.add(pending);
      void pending
        .finally(() => this.pendingSceneDisposals.delete(pending))
        .catch((error: unknown) => console.error('Scene cleanup failed', error));
    } else release();
    if (wasFlying) this.freeCamSource.next(false);
  }

  private reportError(error: unknown): void {
    const transition = this.transition;
    const sceneKey = this.currentKey;
    this.suspendWorld();
    if (!this.isCurrentTransition(transition)) return;
    const failedTransition = ++this.transition;
    this.disposeCurrentScene();
    this.inputManager.clear();
    this.options.onError?.(error);
    this.stateSubject.next({
      phase: 'error',
      sceneKey,
      errorMessage: error instanceof Error ? error.message : String(error),
    });
    if (!this.isCurrentTransition(failedTransition)) return;
    this.loadingSource.next(null);
    this.reconcileActivity();
  }

  private recoveryTick = () => {
    if (this.destroyed || !this.contextLost) return;
    this.renderFrame();
    if (!this.destroyed)
      this.recoveryFrame = this.ownerWindow.requestAnimationFrame(this.recoveryTick);
  };

  private renderFrame = () => {
    if (this.destroyed) return;
    const transition = this.transition;
    try {
      const frame = this.inputManager.takeFrame();
      // UI polling is independent of scene readiness and rendering capability.
      if (!this.freeCam || frame.context !== 'gameplay') this.options.actions.dispatch(frame);
      if (!this.isCurrentTransition(transition) || !this.inputManager.isCurrent(frame)) return;
      const scene = this.currentScene;
      if (!scene || !this.canRender()) {
        this.suspendWorld();
        return;
      }
      const seconds = Math.min(0.25, this.clock.sample(this.ownerWindow.performance.now()));
      const active = frame.context === 'gameplay' && this.inputManager.enabled && !this.freeCam;
      this.freeCam?.update(seconds);
      const world = this.world;
      if (world) {
        const rect = this.canvas.getBoundingClientRect();
        const usingController = this.inputManager.usingController;
        const pointer = usingController ? undefined : this.pointer;
        world.beginFrame(
          frame,
          seconds,
          active,
          { x: pointer?.x ?? rect.width / 2, y: pointer?.y ?? rect.height / 2 },
          () =>
            this.isCurrentTransition(transition) &&
            this.currentScene === scene &&
            this.canRender() &&
            this.inputManager.isCurrent(frame),
          // Losing window focus only releases input; a visible world keeps simulating.
          true,
          usingController ? { cursor: this.cursor, width: rect.width, height: rect.height } : null,
        );
      }
      if (this.stateSubject.value.phase !== 'ready') this.engine.resize();
      try {
        scene.render();
      } finally {
        world?.endFrame();
      }
      if (world && !world.initialized) return;
      if (!this.isCurrentTransition(transition) || this.currentScene !== scene || !this.canRender())
        return;
      const state = this.stateSubject.value;
      if (state.phase !== 'ready') this.stateSubject.next({ ...state, phase: 'ready' });
      if (this.isCurrentTransition(transition) && this.loadingSource.value !== null)
        this.loadingSource.next(null);
      if (state.phase !== 'ready' && state.sceneKey === 'MainMenu') this.options.onMenuReady?.();
    } catch (error) {
      if (!(error instanceof FrameOwnershipChanged) && this.isCurrentTransition(transition))
        this.reportError(error);
    }
  };
}
