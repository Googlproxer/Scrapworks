import '@babylonjs/core/Rendering/outlineRenderer';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { OPENING_SETTINGS } from '@content/opening';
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
    const building = view.buildings.find(
      (entry) => entry.id === this.selection.entity && entry.buildingId !== 'test-building',
    );
    const reachable =
      !!building &&
      buildingDistance(this.definition, view.player.position, building) <=
        OPENING_SETTINGS.reach + 1e-9;
    this.highlight(building?.id ?? null, view, reachable);
    this.publish({
      target: building?.id ?? null,
      buildingId: building?.buildingId ?? null,
      reachable,
    });
    if (building && reachable && actionPressed(input, 'confirm')) {
      port.remove(building.id);
      this.frame.validateOwnership();
    }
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
    for (const mesh of this.highlighted) if (!mesh.isDisposed()) mesh.renderOverlay = false;
    this.highlighted = [];
    if (!id || !view) return;
    const color = reachable ? REMOVABLE : OUT_OF_REACH;
    for (const mesh of this.scene.meshes) {
      if ((mesh.metadata as { worldEntity?: string } | null)?.worldEntity !== id) continue;
      mesh.overlayColor = color;
      mesh.overlayAlpha = 0.55;
      mesh.renderOverlay = true;
      this.highlighted.push(mesh);
    }
  }

  protected override onDestroy(): void {
    for (const mesh of this.highlighted) if (!mesh.isDisposed()) mesh.renderOverlay = false;
    this.highlighted = [];
  }
}
