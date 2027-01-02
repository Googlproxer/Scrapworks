import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { GridCell, WorldDefinition } from '@contracts/world';
import { cellCenter, constructionGrid, sceneToMetres, worldToCell } from '@core/world-grid';
import { terrainHeight } from '@core/world-terrain';
import { depositCollider } from '@content/deposit-collision';
import { ConstructionIndex } from '@simulation/construction';
import { isMachineKind } from '@content/factory';
import type { WorldView } from '@contracts/world';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { BuildingBatches } from './building-batches';
import type { WorldFrame } from './world-frame';
import { materialMarkerPoint } from './machine-geometry';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { powerTerminal } from './power-wire';

const SELECTION_CURSOR = new Color3(0.1, 0.75, 0.8);
const REMOVAL_CURSOR = Color3.FromHexString('#e8574a');

export class SelectionController extends PresentationBehavior {
  public cell: GridCell | null = null;
  public entity: string | null = null;
  private readonly selector: Mesh;
  private readonly material: StandardMaterial;
  private readonly guideRings: Mesh[] = [];
  private index: ConstructionIndex;
  private buildings?: WorldView['buildings'];
  private deconstructing = false;

  public constructor(
    node: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly frame: WorldFrame,
    private readonly batches?: BuildingBatches,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'SelectionController');
    this.index = new ConstructionIndex(definition);
    const ground = this.scene.getMeshByName('ground');
    if (ground && !definition.landscape) {
      ground.metadata = { ...ground.metadata, terrain: true };
      ground.isPickable = true;
    }
    this.selector = MeshBuilder.CreateGround(
      'cell-selection',
      { width: 98, height: 98 },
      this.scene,
    );
    this.selector.isPickable = false;
    this.material = new StandardMaterial('selection', this.scene);
    this.material.specularColor = Color3.Black();
    this.material.disableLighting = true;
    this.showMode(false);
    this.selector.material = this.material;
    this.selector.setEnabled(false);
  }

  protected override onLateUpdate(): void {
    this.showGuidance();
    if (!this.frame.active) {
      this.selector.setEnabled(false);
      return;
    }
    this.pick(this.frame.pointer.x, this.frame.pointer.y);
    if (
      !this.frame.placing &&
      !this.frame.deconstructing &&
      !this.frame.vehicleHandled &&
      actionPressed(this.frame.input, 'interact') &&
      this.selectable()
    )
      this.frame.options.selection.next(
        this.entity
          ? { kind: 'entity', id: this.entity }
          : this.cell
            ? { kind: 'cell', cell: this.cell }
            : null,
      );
    this.frame.validateOwnership();
  }

  /** A seated driver can only open their own vehicle's cargo; everything else waits. */
  private selectable(): boolean {
    const driven = this.frame.view?.vehicles?.find((vehicle) => vehicle.driven);
    return !driven || this.entity === driven.id;
  }

  private showGuidance(): void {
    const hint = this.frame.active ? this.frame.options.guidance?.() : null;
    const view = this.frame.view;
    const markers = hint?.kind === 'targets' ? hint.markers : [];
    for (const [index, marker] of markers.entries()) {
      const building = view?.buildings.find((item) => item.id === marker.entity);
      const deposit = view?.deposits.find((item) => item.id === marker.entity && item.quantity > 0);
      // A deposit stands at its footprint's centre, not at its own position.
      const middle = deposit && depositCollider(this.definition.grid, deposit).center;
      const ground =
        building?.position ?? (deposit && middle && { ...middle, y: deposit.position.y });
      const port =
        marker.port && marker.port !== 'power' && building
          ? materialMarkerPoint(building, marker.port)
          : undefined;
      const point =
        port ??
        (marker.port === 'power' && building
          ? powerTerminal(building)
          : ground && new Vector3(ground.x * 100, ground.y * 100 + 9, ground.z * 100));
      if (!point) {
        this.guideRings[index]?.setEnabled(false);
        continue;
      }
      const ring = this.guideRings[index] ?? this.createGuideRing(index);
      ring.position.copyFrom(point);
      ring.position.y += 3;
      // Wide enough to show around a machine or a deposit's model.
      const scale = marker.port ? 0.68 : 2.6;
      ring.scaling.setAll(scale);
      ring.setEnabled(true);
    }
    for (let index = markers.length; index < this.guideRings.length; index++)
      this.guideRings[index]?.setEnabled(false);
  }

  private createGuideRing(index: number): Mesh {
    const ring = MeshBuilder.CreateTorus(
      'objective-marker',
      { diameter: 70, thickness: 7 },
      this.scene,
    );
    const material = new StandardMaterial('objective-marker', this.scene);
    material.disableLighting = true;
    material.emissiveColor = Color3.FromHexString('#f4ce72');
    ring.material = material;
    ring.isPickable = false;
    this.guideRings[index] = ring;
    return ring;
  }

  public pick(x: number, y: number): void {
    const buildings = this.frame.view?.buildings;
    if (buildings !== this.buildings) {
      this.buildings = buildings;
      this.index = new ConstructionIndex(this.definition, buildings);
    }
    const grid = constructionGrid(this.definition.grid);
    const hit = this.scene.pick(x, y, (mesh) => mesh.metadata?.terrain === true);
    this.cell = hit?.pickedPoint ? worldToCell(grid, sceneToMetres(hit.pickedPoint)) : null;
    const entity = this.scene.pick(
      x,
      y,
      (mesh) =>
        mesh.isEnabled() && mesh.isVisible && mesh.isPickable && !!mesh.metadata?.worldEntity,
    );
    const ray = this.scene.createPickingRay(x, y, null, this.scene.activeCamera);
    const building = this.batches?.pick(ray);
    const picked =
      building && (!entity?.hit || building.distance < entity.distance)
        ? building.id
        : (entity?.pickedMesh?.metadata?.worldEntity as string | undefined);
    const occupied = this.cell ? this.index.buildingAt(this.cell) : undefined;
    // A deposit gives way to the building on it, but a buggy in front of a building does not.
    const direct =
      !!picked &&
      (this.index.hasBuilding(picked) ||
        !!this.frame.view?.vehicles?.some((vehicle) => vehicle.id === picked));
    this.entity = (direct ? picked : (occupied?.id ?? picked)) ?? null;
    if (
      this.frame.placing &&
      this.frame.options.placement?.current?.()?.key === 'power-connection'
    ) {
      const machine = this.frame.view?.buildings.find((b) => b.id === this.entity);
      if (machine && isMachineKind(machine.buildingId)) this.cell = machine.cell;
    }
    this.selector.setEnabled(!!this.cell);
    if (this.frame.deconstructing !== this.deconstructing) this.showMode(this.frame.deconstructing);
    if (this.cell) {
      const centre = cellCenter(grid, this.cell);
      this.selector.position.set(
        centre.x * 100,
        terrainHeight(this.definition, centre.x, centre.z) * 100 + 1,
        centre.z * 100,
      );
    }
  }

  /** The cursor cell turns red in deconstruct mode so the mode reads even away from buildings. */
  private showMode(deconstructing: boolean): void {
    this.deconstructing = deconstructing;
    this.material.diffuseColor = deconstructing ? REMOVAL_CURSOR.clone() : SELECTION_CURSOR.clone();
    this.material.emissiveColor = this.material.diffuseColor;
    this.material.alpha = deconstructing ? 0.5 : 0.3;
  }

  public buildingAt(cell: GridCell) {
    return this.index.buildingAt(cell);
  }

  protected override onDestroy(): void {
    for (const ring of this.guideRings) ring?.dispose(false, true);
    this.selector.dispose();
    this.material.dispose();
  }
}
