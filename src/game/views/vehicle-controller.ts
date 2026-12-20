import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { VehicleView } from '@contracts/vehicle';
import type { WorldView } from '@contracts/world';
import { VEHICLE_REACH, vehicleDistance, vehicleHeading } from '@content/vehicles';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { WorldFrame } from './world-frame';

/** The vehicle a seated player drives, or the nearest one within reach of a player on foot. */
export function reachableVehicle(view: WorldView): VehicleView | null {
  const vehicles = view.vehicles ?? [];
  const driven = vehicles.find((vehicle) => vehicle.driven);
  if (driven) return driven;
  let best: VehicleView | null = null;
  let bestDistance = VEHICLE_REACH + 1e-9;
  for (const vehicle of vehicles) {
    const distance = vehicleDistance(
      vehicle.model,
      vehicle.position,
      vehicleHeading(vehicle.rotation),
      view.player.position,
    );
    if (distance <= bestDistance) {
      best = vehicle;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * The drive key enters the nearest vehicle in reach or leaves the one being driven; the recover
 * key sets that vehicle back on its wheels. A handled drive press claims the frame's shared key,
 * so inspection does not also open.
 */
export class VehicleController extends PresentationBehavior {
  public constructor(
    node: TransformNode,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'VehicleController');
  }

  protected override onLateUpdate(): void {
    this.frame.vehicleHandled = false;
    const { view, input, options } = this.frame;
    const port = options.vehicles;
    if (!port || !view || !this.frame.active || this.frame.placing || this.frame.deconstructing)
      return;
    const target = reachableVehicle(view);
    if (!target) return;
    if (actionPressed(input, 'drive')) {
      this.frame.vehicleHandled = true;
      if (target.driven) port.exit();
      else port.enter(target.id);
      this.frame.validateOwnership();
    } else if (target.driven && actionPressed(input, 'recoverVehicle')) {
      port.recover(target.id);
      this.frame.validateOwnership();
    }
  }
}
