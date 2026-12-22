import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Scene } from '@babylonjs/core/scene';
import type {
  DepositView,
  ResourceId,
  WorldDefinition,
  WorldEntityDefinition,
} from '@contracts/world';
import { entityCollider } from '@core/world-collision';
import { attachDebugDraw } from '../debug/draw/debug-draw';
import type { DebugAttachment } from '../debug/draw/types';
import { conveyorExitMarker, type ConveyorModels } from './conveyor-models';
import { fitShorelineAttachment, machineGeometry } from './machine-geometry';
import { isMachineKind } from '@content/factory';
import { isTransportKind } from '@content/transport';
import type { BuildingView } from '@contracts/world';
import { buildingColliders } from '@content/machinery-spatial';
import { inclineSegment } from './port-marker';

/** Placeholder deposit tints; scrap keeps the template's own material. */
const DEPOSIT_COLOURS: Readonly<Partial<Record<ResourceId, string>>> = {
  coal: '#353831',
  'iron-ore': '#8a5a44',
  'copper-ore': '#b87346',
  silica: '#7b7458',
  'lithium-salt': '#d8d2c0',
  tourmaline: '#5fb8c4',
};
/** Sealed deposits read as dull, dead ground until restoration opens them. */
const SEALED_TINT = Color3.FromHexString('#5d5953');
const SEALED_MIX = 0.7;

/** A scene resource owner, identified by a detached simulation entity ID. */
export class EntityView {
  public readonly mesh: AbstractMesh;
  /** Set for conveyors: the marker that follows the side the belt exits from. */
  public readonly exitMarker?: AbstractMesh;
  private readonly material?: StandardMaterial;
  private readonly depositColour?: Color3;
  private readonly debug: DebugAttachment;
  private item: WorldEntityDefinition;

  public constructor(
    scene: Scene,
    item: WorldEntityDefinition,
    private readonly building: boolean,
    private readonly definition: WorldDefinition,
    template?: AbstractMesh | null,
    conveyors?: ConveyorModels,
  ) {
    this.item = item;
    const kind = (item as Partial<BuildingView>).buildingId;
    const tint = building ? undefined : DEPOSIT_COLOURS[(item as Partial<DepositView>).kind!];
    const shared = kind === 'conveyor' ? conveyors?.create(item.id) : undefined;
    if (shared) this.exitMarker = conveyorExitMarker(shared);
    else if (building) {
      this.material = new StandardMaterial(`building:${item.id}`, scene);
      const colours: Readonly<Record<string, string>> = {
        'solar-panel': '#416d91',
        'wind-turbine': '#d6d9c8',
        recycler: '#b9854e',
        'basic-fabricator': '#628a75',
        'medium-fabricator': '#477d91',
        'advanced-fabricator': '#5b6f96',
        'coal-smelter': '#5e4a3f',
        smelter: '#7d5a48',
        extractor: '#ac9a54',
        laboratory: '#6b9290',
        'water-pump': '#648b9c',
        pipe: '#729fa9',
        'pipe-junction': '#729fa9',
        'water-treatment': '#77a9b4',
        'water-tank': '#688c9d',
        'item-storage': '#9b7048',
        'water-return': '#77a9b4',
        greenhouse: '#72965b',
        battery: '#a59554',
        'coal-generator': '#53534c',
        'air-scrubber': '#8fa98a',
      };
      this.material.diffuseColor = Color3.FromHexString(colours[kind ?? ''] ?? '#384a4d');
      this.material.specularColor = Color3.Black();
    } else if (tint) {
      this.depositColour = Color3.FromHexString(tint);
      this.material = new StandardMaterial(`deposit:${item.id}`, scene);
      this.material.diffuseColor = this.depositColour;
      this.material.specularColor = Color3.Black();
    }
    this.mesh =
      shared ??
      (building && (kind === 'test-building' || isMachineKind(kind) || isTransportKind(kind))
        ? machineGeometry(
            scene,
            kind,
            item.id,
            this.material!,
            true,
            (item as BuildingView).pipeTurn,
          )
        : building
          ? MeshBuilder.CreateBox(
              `entity:${item.id}`,
              {
                width: item.footprint.width * definition.grid.metresPerCell * 100,
                height: 120,
                depth: item.footprint.depth * definition.grid.metresPerCell * 100,
              },
              scene,
            )
          : (template?.clone(`entity:${item.id}`, null) ??
            MeshBuilder.CreateBox(`entity:${item.id}`, { size: 150 }, scene)));
    if (this.material) {
      this.mesh.material = this.material;
    }
    this.mesh.metadata = { worldEntity: item.id };
    this.mesh.isPickable = true;
    this.mesh.setEnabled(true);
    this.sync(item);
    this.debug = attachDebugDraw(this.mesh, { category: 'collision', space: 'world' }, (draw) => {
      const colliders = this.building
        ? buildingColliders(this.item as BuildingView)
        : [entityCollider(this.definition.grid, this.item)];
      const color = '#ff9900';
      for (const [part, collider] of colliders.entries()) {
        if (collider.shape === 'box') {
          draw.box(`bounds-${part}`, {
            center: collider.center,
            dimensions: { x: collider.width, y: collider.height, z: collider.depth },
            color,
          });
        } else {
          const bottom = { ...collider.center, y: collider.center.y - collider.height / 2 };
          const top = { ...bottom, y: bottom.y + collider.height };
          draw.circle('bottom', { center: bottom, radius: collider.radius, color });
          draw.circle('top', { center: top, radius: collider.radius, color });
          for (const [index, x, z] of [
            [0, collider.radius, 0],
            [1, -collider.radius, 0],
            [2, 0, collider.radius],
            [3, 0, -collider.radius],
          ] as const)
            draw.line(`side-${index}`, {
              start: { ...bottom, x: bottom.x + x, z: bottom.z + z },
              end: { ...top, x: top.x + x, z: top.z + z },
              color,
            });
        }
      }
    });
  }

  public matchesBuilding(building: BuildingView): boolean {
    const previous = this.item as BuildingView;
    return previous.buildingId === building.buildingId && previous.pipeTurn === building.pipeTurn;
  }

  public sync(
    item: WorldEntityDefinition & Partial<Pick<DepositView, 'quantity' | 'sealed'>>,
  ): void {
    this.item = item;
    this.mesh.setEnabled(item.quantity === undefined || item.quantity > 0);
    this.mesh.rotation.y = (item.rotation * Math.PI) / 2;
    if (this.building) {
      inclineSegment(this.mesh, (item as BuildingView).rise);
      fitShorelineAttachment(this.mesh, this.definition, item as BuildingView);
      this.mesh.position.set(item.position.x * 100, item.position.y * 100, item.position.z * 100);
      return;
    }
    if (this.material && this.depositColour)
      this.material.diffuseColor = item.sealed
        ? Color3.Lerp(this.depositColour, SEALED_TINT, SEALED_MIX)
        : this.depositColour;
    const width = item.rotation % 2 ? item.footprint.depth : item.footprint.width;
    const depth = item.rotation % 2 ? item.footprint.width : item.footprint.depth;
    const { metresPerCell } = this.definition.grid;
    this.mesh.position.set(
      (item.position.x + ((width - 1) * metresPerCell) / 2) * 100,
      item.position.y * 100 -
        this.mesh.getBoundingInfo().boundingBox.minimum.y * this.mesh.scaling.y,
      (item.position.z + ((depth - 1) * metresPerCell) / 2) * 100,
    );
  }

  public dispose(): void {
    this.debug.dispose();
    this.mesh.dispose();
    this.material?.dispose();
  }
}
