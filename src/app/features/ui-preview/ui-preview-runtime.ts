import type { DepositView } from '@contracts/world';
import { computed, Service, signal } from '@angular/core';
import type { SceneKey } from '@contracts/game-state';
import type { ControllerAim } from '@contracts/game-client';
import { defaultProfile, type ControllerType } from '@contracts/input';
import type { CommandSubmission } from '@contracts/session-event';
import type { Inspection } from '@contracts/simulation';
import { isToolbarSlot } from '@contracts/toolbar';
import { EMPTY } from 'rxjs';
import type { GameRuntimeService } from '../game/game-runtime.service';
import { OpeningUiController } from '../game/opening-ui-controller';
import type { PreviewFixture } from './ui-preview.fixtures';

type PreviewRuntimePort = Pick<
  GameRuntimeService,
  | 'activeController'
  | 'activePlaceable'
  | 'canFocusCrafting'
  | 'closeMachineInspection'
  | 'command'
  | 'controllerAim'
  | 'controlsHelpHeld'
  | 'currentSceneKey'
  | 'deconstructionFeedback'
  | 'deconstructionWarning'
  | 'errorMessage'
  | 'events$'
  | 'fieldKitOpen'
  | 'focusViewport'
  | 'freeCamActive'
  | 'inspection'
  | 'inspectionOutOfReach'
  | 'isReady'
  | 'locatedMachine'
  | 'locateMachine'
  | 'machineDistance'
  | 'machineInspectionId'
  | 'machineOnScreen'
  | 'openMachineInspection'
  | 'placementFeedback'
  | 'placementLabel'
  | 'requestWorkExit'
  | 'resolveDeconstruction'
  | 'resolveWorkExit'
  | 'selectedEntityId'
  | 'selectionLabel'
  | 'selectPlaceable'
  | 'setInputEnabled'
  | 'setUiFocused'
  | 'subscribeActions'
  | 'toggleFieldKit'
  | 'toolbar'
  | 'workExitWarning'
  | 'world'
> & { readonly settings: Pick<GameRuntimeService['settings'], 'profile'> };

/** Supplies only the runtime capabilities read by the mounted preview components. */
@Service({ autoProvided: false })
export class UiPreviewRuntime implements PreviewRuntimePort {
  private readonly fixture = signal<PreviewFixture | null>(null);
  private readonly toolbarSlot = signal<number | null>(null);
  private readonly inspected = signal<Inspection | null>(null);
  public readonly inspection = this.inspected.asReadonly();
  public readonly machineInspectionId = computed(() => this.inspection()?.id ?? null);
  public readonly inspectionOutOfReach = computed(() => !!this.fixture()?.outOfReach);
  public readonly selectedEntityId = this.machineInspectionId;
  public readonly world = computed(() => this.fixture()?.world ?? null);
  public readonly toolbar = computed(() => {
    const toolbar = this.world()?.opening?.state.toolbar;
    return toolbar && { ...toolbar, active: this.toolbarSlot() ?? toolbar.active };
  });
  public readonly activePlaceable = computed(() => {
    const toolbar = this.toolbar();
    return toolbar?.slots[toolbar.active] ?? null;
  });
  public readonly selectionLabel = computed(() => this.fixture()?.selectionLabel ?? null);
  public readonly placementLabel = computed(() => this.fixture()?.placementLabel ?? null);
  public readonly placementFeedback = computed(() => this.fixture()?.placementFeedback ?? null);
  public readonly deconstructionFeedback = computed(
    () => this.fixture()?.deconstructionFeedback ?? null,
  );
  private readonly warningDismissed = signal(false);
  public readonly deconstructionWarning = computed(() =>
    this.warningDismissed() ? null : (this.fixture()?.deconstructionWarning ?? null),
  );
  public readonly currentSceneKey = signal<SceneKey | null>('Game').asReadonly();
  public readonly isReady = signal(true).asReadonly();
  public readonly errorMessage = signal<string | null>(null).asReadonly();
  public readonly freeCamActive = signal(false).asReadonly();
  /** Previews always show keyboard and mouse controls. */
  public readonly activeController = signal<ControllerType | null>(null).asReadonly();
  public readonly controllerAim = signal<ControllerAim | null>(null).asReadonly();
  public readonly controlsHelpHeld = signal(false);
  public readonly events$ = EMPTY;
  public readonly settings = { profile: signal(defaultProfile).asReadonly() };
  private focusAfterClose?: () => void;
  private readonly openingUi = new OpeningUiController({
    world: this.world,
    selectedEntityId: this.selectedEntityId,
    depositDistance: (deposit) => this.depositDistance(deposit),
    submit: () => this.command(),
    setUiFocused: () => this.setUiFocused(),
    focusViewport: () => this.focusViewport(),
  });
  public readonly fieldKitOpen = this.openingUi.fieldKitOpen;
  public readonly workExitWarning = this.openingUi.workExitWarning;

  public initialize(fixture: PreviewFixture, kitOpen: boolean, focusAfterClose: () => void): void {
    this.focusAfterClose = focusAfterClose;
    this.fixture.set(fixture);
    this.warningDismissed.set(false);
    this.openingUi.restoreCrafting(kitOpen);
    this.openInspector();
  }

  public openInspector(): void {
    this.inspected.set(this.fixture()?.inspection ?? null);
  }

  private readonly located = signal<string | null>(null);
  public readonly locatedMachine = this.located.asReadonly();

  public locateMachine(id: string | null): void {
    this.located.set(id === this.located() ? null : id);
  }

  /** Flat distance between fixture positions; previews have no construction grid. */
  public machineDistance(id: string): number | null {
    const world = this.world(),
      building = world?.buildings.find((entry) => entry.id === id);
    if (!world || !building) return null;
    const { x, z } = world.player.position;
    return Math.hypot(building.position.x - x, building.position.z - z);
  }

  public depositDistance({ position }: DepositView): number {
    const player = this.world()?.player.position;
    return player ? Math.hypot(position.x - player.x, position.z - player.z) : Infinity;
  }

  /** Previews draw no world, so every fixture building counts as visible. */
  public machineOnScreen(): boolean {
    return true;
  }

  public openMachineInspection(id: string): void {
    const inspection = this.fixture()?.inspection;
    if (inspection?.id === id) this.inspected.set(inspection);
  }

  public closeMachineInspection(): void {
    this.inspected.set(null);
  }

  public toggleFieldKit(): void {
    this.openingUi.toggleFieldKit();
  }

  public requestWorkExit(continuation: () => void): void {
    this.openingUi.requestWorkExit(continuation);
  }

  public resolveWorkExit(cancel: boolean): void {
    this.openingUi.resolveWorkExit(cancel);
  }

  /** Previews never remove buildings; answering only closes the warning. */
  public resolveDeconstruction(): void {
    this.warningDismissed.set(true);
  }

  public selectPlaceable(slot: number): void {
    if (isToolbarSlot(slot)) this.toolbarSlot.set(slot);
  }

  public command(): CommandSubmission {
    return { status: 'unavailable' };
  }

  public canFocusCrafting(): boolean {
    return true;
  }

  public setInputEnabled(): void {
    // Preview dialogs have no game input to pause.
  }

  public setUiFocused(): void {
    // Browser focus is sufficient for the preview components.
  }

  public subscribeActions(): () => void {
    // Fixture controls use their DOM bindings without game action frames.
    return () => undefined;
  }

  public focusViewport(): void {
    this.focusAfterClose?.();
  }
}
