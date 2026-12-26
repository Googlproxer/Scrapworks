import type { Subject } from 'rxjs';
import type { GraphicsSettings } from '@contracts/graphics';
import type {
  ControllerAim,
  DeconstructionFeedback,
  DeconstructionPort,
  PlacementPort,
  VehiclePort,
  SalvagePort,
  PlacementFeedback,
  WorldSelection,
  WorldSessionBridge,
  WorldGuidance,
} from '@contracts/game-client';

/** Only the capabilities needed by world presentation, owned by its client. */
export interface WorldScenePorts {
  readonly session: WorldSessionBridge;
  readonly placement?: PlacementPort;
  readonly deconstruction?: DeconstructionPort;
  readonly vehicles?: VehiclePort;
  readonly salvage?: SalvagePort;
  readonly guidance?: () => WorldGuidance | null;
  /** Building the player asked to find from the problems list, or null. */
  readonly located?: () => string | null;
  readonly developerFixture?: boolean;
  readonly graphicsSettings?: GraphicsSettings;
  readonly selection: Subject<WorldSelection>;
  readonly placementFeedback: Subject<PlacementFeedback | null>;
  readonly deconstructionFeedback: Subject<DeconstructionFeedback | null>;
  readonly controllerAim?: Subject<ControllerAim | null>;
}
