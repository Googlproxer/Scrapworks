import '@babylonjs/core/Rendering/outlineRenderer';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { InstancedMesh } from '@babylonjs/core/Meshes/instancedMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { OPENING_SETTINGS } from '@content/opening';
import { VEHICLE_REACH, vehicleDistance, vehicleHeading } from '@content/vehicles';
import { buildingDistance } from '@simulation/construction';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { SelectionController } from './selection-controller';
import type { WorldFrame } from './world-frame';

/** Coral tint for a building a click would remove; amber when the player is out of reach. */
const REMOVABLE = Color3.FromHexString('#e8574a');
const OUT_OF_REACH = Color3.FromHexString('#f4ce72');

/**
 * Deconstruct mode: a hotkey toggles it like build mode, the building under the pointer is tinted,
 * and Confirm hands it to the application, which warns before removing a working machine.
 */
export class DeconstructionController extends PresentationBehavior {
  private active = false;
  private highlighted: AbstractMesh[] = [];
  /** Instances share one overlay, so a highlighted conveyor is drawn once more as its own mesh. */
  private readonly copies: Mesh[] = [];
  private highlightKey = '';
  private feedbackKey = '';

  public constructor(
    node: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly selection: SelectionController,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'DeconstructionController');
  }

  protected override onUpdate(): void {
    if (!this.frame.options.deconstruction) return;
    const input = this.frame.input;
    if (!this.frame.active) this.active = false;
    else if (actionPressed(input, 'deconstruct')) this.active = !this.active;
    // Build mode and deconstruct mode are exclusive; either key or Cancel leaves this one.
    if (actionPressed(input, 'build') || actionPressed(input, 'cancel')) this.active = false;
    this.frame.deconstructing = this.active && this.frame.active;
  }

  protected override onLateUpdate(): void {
    const { input, view, options } = this.frame;
    const port = options.deconstruction;
    if (!port) return;
    if (!this.frame.deconstructing || !view) {
      this.highlight(null, view, false);
      this.publish(null);
      return;
    }
    const target = this.target(view);
    this.highlight(target?.id ?? null, view, !!target?.reachable);
    this.publish({
      target: target?.id ?? null,
      buildingId: target?.buildingId ?? null,
      reachable: !!target?.reachable,
    });
    if (target?.reachable && actionPressed(input, 'confirm')) {
      port.remove(target.id);
      this.frame.validateOwnership();
    }
  }

  /** The building, or parked vehicle, under the pointer and whether the player can reach it. */
  private target(view: WorldView): { id: string; buildingId: string; reachable: boolean } | null {
    const id = this.selection.entity;
    const building = view.buildings.find(
      (entry) => entry.id === id && entry.buildingId !== 'test-building',
    );
    if (building)
      return {
        id: building.id,
        buildingId: building.buildingId,
        reachable:
          buildingDistance(this.definition, view.player.position, building) <=
          OPENING_SETTINGS.reach + 1e-9,
      };
    const vehicle = view.vehicles?.find((entry) => entry.id === id && !entry.driven);
    if (!vehicle) return null;
    return {
      id: vehicle.id,
      buildingId: vehicle.model,
      reachable:
        vehicleDistance(
          vehicle.model,
          vehicle.position,
          vehicleHeading(vehicle.rotation),
          view.player.position,
        ) <=
        VEHICLE_REACH + 1e-9,
    };
  }

  private publish(
    feedback: {
      target: string | null;
      buildingId: string | null;
      reachable: boolean;
    } | null,
  ): void {
    const key = feedback ? `${feedback.target}:${feedback.reachable}` : '';
    if (key === this.feedbackKey) return;
    this.feedbackKey = key;
    this.frame.options.deconstructionFeedback.next(feedback);
    this.frame.validateOwnership();
  }

  /** Tint every part of the target; rebuilt views replace meshes, so the view is part of the key. */
  private highlight(id: string | null, view: WorldView | undefined, reachable: boolean): void {
    const key = id ? `${id}:${reachable}` : '';
    if (key === this.highlightKey && (!id || this.highlighted.every((m) => !m.isDisposed())))
      return;
    this.highlightKey = key;
    this.clearHighlight();
    if (!id || !view) return;
    const color = reachable ? REMOVABLE : OUT_OF_REACH;
    const parts = this.scene.meshes.filter(
      (mesh) => (mesh.metadata as { worldEntity?: string } | null)?.worldEntity === id,
    );
    for (const part of parts) {
      const mesh = part instanceof InstancedMesh ? this.copy(part) : part;
      mesh.overlayColor = color;
      mesh.overlayAlpha = 0.55;
      mesh.renderOverlay = true;
      this.highlighted.push(mesh);
    }
  }

  private copy(instance: InstancedMesh): Mesh {
    const mesh = instance.sourceMesh.clone(`highlight:${instance.name}`, instance, true);
    mesh.position.setAll(0);
    mesh.rotation.setAll(0);
    mesh.isPickable = false;
    mesh.isVisible = true;
    this.copies.push(mesh);
    return mesh;
  }

  private clearHighlight(): void {
    for (const mesh of this.highlighted) if (!mesh.isDisposed()) mesh.renderOverlay = false;
    for (const mesh of this.copies) mesh.dispose();
    this.highlighted = [];
    this.copies.length = 0;
  }

  protected override onDestroy(): void {
    this.clearHighlight();
  }
}
