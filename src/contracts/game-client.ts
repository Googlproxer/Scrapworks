import type { DriveInput } from './vehicle';
import type { GameTickHandler } from './game-tick';
import type {
  ActionFrame,
  BindingProfile,
  ButtonControl,
  Context,
  ControllerInfo,
  ControllerType,
} from './input';
import type {
  GridCell,
  PlacementResult,
  PlacementRejection,
  WorldDefinition,
  WorldView,
} from './world';

export interface UiKeyInput {
  readonly code: string;
  readonly down: boolean;
  readonly repeat?: boolean;
  readonly composing?: boolean;
  readonly editable?: boolean;
}

export interface GameInputPort {
  setContext(context: Context | null): void;
  updateBindings(profile: BindingProfile): void;
  selectController(id: string | null): boolean;
  subscribeControllers(listener: (controllers: readonly ControllerInfo[]) => void): () => void;
  /** Reports the controller in the player's hands, or null while they use keyboard and mouse. */
  subscribeActiveController(listener: (type: ControllerType | null) => void): () => void;
  captureBinding(listener: (control: ButtonControl) => void): () => void;
  handleUiKeyboard(input: UiKeyInput): boolean;
  handleUiPointer(input: { button: number; down: boolean }): boolean;
  focus(): void;
}

/** The application owns the session; the renderer supplies its single frame source. */
export interface WorldSessionBridge {
  initialize(definition: WorldDefinition): Promise<void>;
  registerCompletedTickHandler(handler: GameTickHandler, order?: number): () => void;
  frame(
    seconds: number,
    movement: { x: number; z: number; drive?: DriveInput },
    sprint: boolean,
    active: boolean,
    simulationActive?: boolean,
  ): WorldView;
  /** Drain presentation notifications and submit credits after this frame pins its completed view. */
  completeFrame(): void;
  /** Suspend input/time without sampling or publishing another view during teardown. */
  suspend(): void;
  /** Presentation may keep animating while gameplay input belongs to UI. */
  isSimulationActive(): boolean;
}

/** Renderer diagnostics stay separate from gameplay and application load errors. */
export interface InspectorState {
  readonly phase: 'closed' | 'loading' | 'open' | 'error';
  readonly errorMessage: string | null;
}

export interface PlacementPort {
  /** Missing only in the isolated legacy development-fixture presentation tests. */
  current?(): {
    readonly key: string;
    readonly slot?: number;
    readonly footprint: { readonly width: number; readonly depth: number };
  } | null;
  /** Power connections use an optional first-machine anchor; machines use one click. */
  place(cell: GridCell, rotation: 0 | 1 | 2 | 3, anchor?: string): void;
  preview(cell: GridCell, rotation: 0 | 1 | 2 | 3, anchor?: string): PlacementResult;
}

/** Deconstruct mode hands the clicked building to the application, which owns the warning. */
export interface DeconstructionPort {
  remove(target: string): void;
}

/** The drive key hands vehicle requests to the application, which submits them as commands. */
export interface VehiclePort {
  enter(target: string): void;
  exit(): void;
  recover(target: string): void;
}

/** The contextual button's salvage; releasing the button ends it. */
export interface SalvagePort {
  start(target: string): void;
}

/** What a controller button would do right now, for the prompt beside the cursor. */
export interface ControllerPrompt {
  readonly action: 'act' | 'drive';
  readonly verb:
    | 'place'
    | 'connect'
    | 'remove'
    | 'inspect'
    | 'pickup'
    | 'salvage'
    | 'approach'
    | 'sealed'
    | 'cargo'
    | 'enter'
    | 'leave';
}

/** The controller's cursor, as fractions of the viewport from its top left corner. */
export interface ControllerAim {
  readonly x: number;
  readonly y: number;
  /** What the right stick moves. A driver's stick always turns the camera, without a cursor. */
  readonly stick: 'cursor' | 'camera' | 'driving';
  readonly prompts: readonly ControllerPrompt[];
}

/** Deconstruct mode state for the HUD; null while the mode is off. */
export interface DeconstructionFeedback {
  /** Building under the pointer, or null when the pointer is not over one. */
  readonly target: string | null;
  readonly buildingId: string | null;
  /** Whether the player stands close enough to remove the target. */
  readonly reachable: boolean;
}

export interface ActionFrameSink {
  dispatch(frame: ActionFrame): void;
}

export type WorldSelection =
  | { readonly kind: 'entity'; readonly id: string }
  | { readonly kind: 'cell'; readonly cell: GridCell }
  | null;

export interface PlacementFeedback {
  readonly valid: boolean;
  readonly reason: PlacementRejection | null;
  readonly connection?: 'start' | 'end' | 'cancel';
  /** A pylon within range of the one being placed, and whether the bag holds a cable to join it. */
  readonly pylon?: 'joins' | 'needs-cable';
}

/** Optional presentation cue for a live target. It never changes the world or input. */
export type WorldGuidance =
  | { readonly kind: 'placement'; readonly item: string }
  | {
      readonly kind: 'targets';
      readonly markers: readonly {
        readonly entity: string;
        readonly port?: 'input' | 'output' | 'power';
      }[];
    };
