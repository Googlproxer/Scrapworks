import type { DriveInput } from '@contracts/vehicle';
import type { WorldScenePorts } from './world-scene-ports';
import type { ActionFrame } from '@contracts/input';
import type { ControllerPrompt, WorldSessionBridge } from '@contracts/game-client';
import type { WorldView } from '@contracts/world';
import type { VirtualCursor } from '../input/virtual-cursor';
import type { PresentationBehaviorOptions } from '../lifecycle/presentation-behavior';

/** One sampled input snapshot and one completed view shared by the scene's scripts. */
export class WorldFrame {
  public input: ActionFrame = { context: null, revision: 0, states: {} };
  public seconds = 0;
  public active = false;
  public placing = false;
  public deconstructing = false;
  /** The drive key was used on a vehicle this frame, so it must not also inspect. */
  public vehicleHandled = false;
  public simulationActive = false;
  public presentationActive = false;
  public view?: WorldView;
  public pointer = { x: 0, y: 0 };
  /** The controller's cursor over a viewport of this size, or null while the mouse points. */
  public controller: {
    readonly cursor: VirtualCursor;
    readonly width: number;
    readonly height: number;
  } | null = null;

  /** The right stick is moving the cursor, so a shared orbit binding must not turn the camera. */
  public aiming = false;
  /** What the contextual button does while building or deconstructing, set by those modes. */
  public modePrompt: ControllerPrompt | null = null;
  public movement: { x: number; z: number; drive?: DriveInput } = { x: 0, z: 0 };
  public sprint = false;
  public isCurrent: () => boolean = () => false;

  public constructor(public readonly options: WorldScenePorts) {}

  public get session(): WorldSessionBridge {
    return this.options.session;
  }

  public get scriptOptions(): PresentationBehaviorOptions {
    return {
      ticks: this.session,
      isCurrent: () => this.isCurrent(),
      isGameplayActive: () => this.active && this.isCurrent(),
    };
  }

  public validateOwnership(): void {
    if (!this.isCurrent()) throw new FrameOwnershipChanged();
  }
}

/** Abort Babylon's in-progress render when a synchronous application callback replaces its owner. */
export class FrameOwnershipChanged extends Error {}
