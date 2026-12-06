import type { Subject } from 'rxjs';
import type { GraphicsSettings } from '@contracts/graphics';
import type {
  PlacementPort,
  PlacementFeedback,
  WorldSelection,
  WorldSessionBridge,
  WorldGuidance,
} from '@contracts/game-client';

/** Only the capabilities needed by world presentation, owned by its client. */
export interface WorldScenePorts {
  readonly session: WorldSessionBridge;
  readonly placement?: PlacementPort;
  readonly guidance?: () => WorldGuidance | null;
  readonly developerFixture?: boolean;
  readonly graphicsSettings?: GraphicsSettings;
  readonly selection: Subject<WorldSelection>;
  readonly placementFeedback: Subject<PlacementFeedback | null>;
}
