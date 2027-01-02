import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { ControllerAim, ControllerPrompt } from '@contracts/game-client';
import type { GridDefinition, WorldDefinition, WorldPosition, WorldView } from '@contracts/world';
import { depositDistance } from '@content/deposit-collision';
import { OPENING_SETTINGS } from '@content/opening';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { SelectionController } from './selection-controller';
import { reachableVehicle } from './vehicle-controller';
import type { WorldFrame } from './world-frame';

type WorldVerb = 'inspect' | 'cargo' | 'pickup' | 'salvage';

interface WorldAction {
  readonly verb: WorldVerb;
  readonly target: string;
}

/**
 * Resolves the contextual button outside build and deconstruct modes, which use it themselves.
 * Whatever the cursor points at comes first, then what lies within the player's reach, so gathering
 * needs no aiming.
 */
export function worldAction(
  view: WorldView,
  pointed: string | null,
  grid: GridDefinition,
): WorldAction | null {
  const driven = view.vehicles?.find((vehicle) => vehicle.driven);
  if (driven) return { verb: 'cargo', target: driven.id };

  if (pointed) {
    if (view.vehicles?.some((vehicle) => vehicle.id === pointed))
      return { verb: 'cargo', target: pointed };
    if (
      view.buildings.some((entry) => entry.id === pointed && entry.buildingId !== 'test-building')
    )
      return { verb: 'inspect', target: pointed };
    if (view.ground?.some((pile) => pile.id === pointed))
      return { verb: 'pickup', target: pointed };
    if (view.deposits.some((deposit) => deposit.id === pointed && deposit.quantity > 0))
      return { verb: 'salvage', target: pointed };
  }

  const { position } = view.player;
  const deposit = nearest(
    view.deposits.filter((entry) => entry.quantity > 0 && !entry.sealed),
    (entry) => depositDistance(grid, entry, position),
  );
  if (deposit) return { verb: 'salvage', target: deposit };
  const pile = nearest(view.ground ?? [], ({ position: at }) =>
    Math.hypot(at.x - position.x, at.y - position.y, at.z - position.z),
  );
  return pile ? { verb: 'pickup', target: pile } : null;
}

function nearest<T extends { readonly id: string; readonly position: WorldPosition }>(
  entries: readonly T[],
  distance: (entry: T) => number,
): string | null {
  let best: string | null = null;
  let bestDistance: number = OPENING_SETTINGS.reach + 1e-9;
  for (const entry of entries) {
    const away = distance(entry);
    if (away > bestDistance) continue;
    best = entry.id;
    bestDistance = away;
  }
  return best;
}

/** Says why a deposit cannot be salvaged from here, so the prompt never offers a refused press. */
function promptFor(
  view: WorldView,
  { verb, target }: WorldAction,
  grid: GridDefinition,
): ControllerPrompt {
  const deposit = verb === 'salvage' && view.deposits.find((entry) => entry.id === target);
  if (!deposit) return { action: 'act', verb };
  if (deposit.sealed) return { action: 'act', verb: 'sealed' };
  const away = depositDistance(grid, deposit, view.player.position);
  return { action: 'act', verb: away > OPENING_SETTINGS.reach + 1e-9 ? 'approach' : verb };
}

/** Performs the contextual button's world action and publishes the cursor with its prompts. */
export class ContextActionController extends PresentationBehavior {
  private published = '';

  public constructor(
    node: TransformNode,
    private readonly definition: Pick<WorldDefinition, 'grid'>,
    private readonly selection: SelectionController,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'ContextActionController');
  }

  protected override onLateUpdate(): void {
    const { active, view, input, options, placing, deconstructing } = this.frame;
    if (!active || !view) {
      this.publish(null);
      return;
    }
    const action =
      placing || deconstructing
        ? null
        : worldAction(view, this.selection.entity, this.definition.grid);
    this.publish(this.aim(view, action));
    if (!action || !actionPressed(input, 'act')) return;
    if (action.verb === 'salvage') options.salvage?.start(action.target);
    else options.selection.next({ kind: 'entity', id: action.target });
    this.frame.validateOwnership();
  }

  private aim(view: WorldView, action: WorldAction | null): ControllerAim | null {
    const { controller, modePrompt, placing, deconstructing } = this.frame;
    if (!controller) return null;
    const vehicle = placing || deconstructing ? null : reachableVehicle(view);
    const prompts: ControllerPrompt[] = [];
    if (modePrompt) prompts.push(modePrompt);
    else if (action) prompts.push(promptFor(view, action, this.definition.grid));
    if (vehicle) prompts.push({ action: 'drive', verb: vehicle.driven ? 'leave' : 'enter' });
    return {
      x: controller.cursor.x,
      y: controller.cursor.y,
      stick: vehicle?.driven ? 'driving' : controller.cursor.cameraMode ? 'camera' : 'cursor',
      prompts,
    };
  }

  private publish(aim: ControllerAim | null): void {
    const key = aim ? JSON.stringify(aim) : '';
    if (key === this.published) return;
    this.published = key;
    this.frame.options.controllerAim?.next(aim);
    this.frame.validateOwnership();
  }
}
