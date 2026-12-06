import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { GridCell, WorldDefinition } from '@contracts/world';
import { cellCenter, constructionGrid, sceneToMetres, worldToCell } from '@core/world-grid';
import { ConstructionIndex } from '@simulation/construction';
import { isMachineKind } from '@content/factory';
import type { WorldView } from '@contracts/world';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { WorldFrame } from './world-frame';

export class SelectionController extends PresentationBehavior {
  public cell: GridCell | null = null;
  public entity: string | null = null;
  private readonly selector: Mesh;
  private readonly material: StandardMaterial;
  private index: ConstructionIndex;
  private buildings?: WorldView['buildings'];

  public constructor(
    node: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'SelectionController');
    this.index = new ConstructionIndex(definition);
    const ground = this.scene.getMeshByName('ground');
    if (ground) {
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
    this.material.diffuseColor = new Color3(0.1, 0.75, 0.8);
    this.material.specularColor = Color3.Black();
    this.material.alpha = 0.3;
    this.material.disableLighting = true;
    this.material.emissiveColor = this.material.diffuseColor;
    this.selector.material = this.material;
    this.selector.setEnabled(false);
  }

  protected override onLateUpdate(): void {
    if (!this.frame.active) {
      this.selector.setEnabled(false);
      return;
    }
    this.pick(this.frame.pointer.x, this.frame.pointer.y);
    if (!this.frame.placing && actionPressed(this.frame.input, 'interact'))
      this.frame.options.selection.next(
        this.entity
          ? { kind: 'entity', id: this.entity }
          : this.cell
            ? { kind: 'cell', cell: this.cell }
            : null,
      );
    this.frame.validateOwnership();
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
    const entity = this.scene.pick(x, y, (mesh) => !!mesh.metadata?.worldEntity);
    const picked = entity?.pickedMesh?.metadata?.worldEntity as string | undefined;
    const occupied = this.cell ? this.index.buildingAt(this.cell) : undefined;
    this.entity =
      (picked && this.index.hasBuilding(picked) ? picked : (occupied?.id ?? picked)) ?? null;
    if (
      this.frame.placing &&
      this.frame.options.placement?.current?.()?.key === 'power-connection'
    ) {
      const machine = this.frame.view?.buildings.find((b) => b.id === this.entity);
      if (machine && isMachineKind(machine.buildingId)) this.cell = machine.cell;
    }
    this.selector.setEnabled(!!this.cell);
    if (this.cell) {
      const centre = cellCenter(grid, this.cell);
      this.selector.position.set(centre.x * 100, 1, centre.z * 100);
    }
  }

  public buildingAt(cell: GridCell) {
    return this.index.buildingAt(cell);
  }

  protected override onDestroy(): void {
    this.selector.dispose();
    this.material.dispose();
  }
}
