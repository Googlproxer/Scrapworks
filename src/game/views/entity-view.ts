import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Scene } from '@babylonjs/core/scene';
import type { DepositView, WorldDefinition, WorldEntityDefinition } from '@contracts/world';
import { entityCollider, type WorldCollider } from '@core/world-collision';
import { attachDebugDraw } from '../debug/draw/debug-draw';
import type { DebugAttachment, DebugDrawWriter } from '../debug/draw/types';
import { buildingColour, fitShorelineAttachment, machineGeometry } from './machine-geometry';
import { isMachineKind } from '@content/factory';
import { isTransportKind } from '@content/transport';
import type { BuildingView } from '@contracts/world';
import { buildingColliders } from '@content/machinery-spatial';
import { depositCollider } from '@content/deposit-collision';
import { depositGeometry } from './deposit-shapes';
import { inclineSegment } from './port-marker';

/** Outline the simulation's own collision shapes. */
export function drawColliders(
  draw: DebugDrawWriter,
  colliders: readonly WorldCollider[],
  prefix = '',
): void {
  const color = '#ff9900';
  for (const [part, collider] of colliders.entries()) {
    if (collider.shape === 'box') {
      draw.box(`${prefix}bounds-${part}`, {
        center: collider.center,
        dimensions: { x: collider.width, y: collider.height, z: collider.depth },
        color,
      });
    } else {
      const bottom = { ...collider.center, y: collider.center.y - collider.height / 2 };
      const top = { ...bottom, y: bottom.y + collider.height };
      draw.circle(`${prefix}bottom`, { center: bottom, radius: collider.radius, color });
      draw.circle(`${prefix}top`, { center: top, radius: collider.radius, color });
      for (const [index, x, z] of [
        [0, collider.radius, 0],
        [1, -collider.radius, 0],
        [2, 0, collider.radius],
        [3, 0, -collider.radius],
      ] as const)
        draw.line(`${prefix}side-${index}`, {
          start: { ...bottom, x: bottom.x + x, z: bottom.z + z },
          end: { ...top, x: top.x + x, z: top.z + z },
          color,
        });
    }
  }
}

/** A scene resource owner, identified by a detached simulation entity ID. */
export class EntityView {
  public readonly mesh: AbstractMesh;
  private readonly material?: StandardMaterial;
  /** Whether the deposit's shape was last drawn sealed; undefined until it is first drawn. */
  private sealed?: boolean;
  private readonly debug: DebugAttachment;
  private item: WorldEntityDefinition;

  public constructor(
    scene: Scene,
    item: WorldEntityDefinition,
    private readonly building: boolean,
    private readonly definition: WorldDefinition,
    template?: AbstractMesh | null,
  ) {
    this.item = item;
    const kind = (item as Partial<BuildingView>).buildingId;
    const deposit = !building && 'kind' in item;
    if (building) {
      this.material = new StandardMaterial(`building:${item.id}`, scene);
      this.material.diffuseColor = Color3.FromHexString(buildingColour(kind));
      this.material.specularColor = Color3.Black();
    } else if (deposit) {
      // Its colours are in the shape, so each loose gear or stone can have its own.
      this.material = new StandardMaterial(`deposit:${item.id}`, scene);
      this.material.specularColor = Color3.Black();
    }
    this.mesh =
      building && (kind === 'test-building' || isMachineKind(kind) || isTransportKind(kind))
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
          : deposit
            ? new Mesh(`entity:${item.id}`, scene)
            : (template?.clone(`entity:${item.id}`, null) ??
              MeshBuilder.CreateBox(`entity:${item.id}`, { size: 150 }, scene));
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
        : deposit
          ? [depositCollider(this.definition.grid, this.item as DepositView)]
          : [entityCollider(this.definition.grid, this.item)];
      drawColliders(draw, colliders);
    });
  }

  public matchesBuilding(building: BuildingView): boolean {
    const previous = this.item as BuildingView;
    return previous.buildingId === building.buildingId && previous.pipeTurn === building.pipeTurn;
  }

  public sync(item: WorldEntityDefinition & Partial<DepositView>): void {
    this.item = item;
    this.mesh.setEnabled(item.quantity === undefined || item.quantity > 0);
    this.mesh.rotation.y = (item.rotation * Math.PI) / 2;
    if (this.building) {
      inclineSegment(this.mesh, (item as BuildingView).rise);
      fitShorelineAttachment(this.mesh, this.definition, item as BuildingView);
      this.mesh.position.set(item.position.x * 100, item.position.y * 100, item.position.z * 100);
      return;
    }
    const sealed = item.sealed ?? false;
    if (item.kind && this.sealed !== sealed) {
      this.sealed = sealed;
      depositGeometry(item.kind, sealed).applyToMesh(this.mesh as Mesh);
    }
    const width = item.rotation % 2 ? item.footprint.depth : item.footprint.width;
    const depth = item.rotation % 2 ? item.footprint.width : item.footprint.depth;
    const { metresPerCell } = this.definition.grid;
    this.mesh.position.set(
      (item.position.x + ((width - 1) * metresPerCell) / 2) * 100,
      // Deposits are shaped around the ground; other meshes stand on it.
      item.position.y * 100 -
        (item.kind ? 0 : this.mesh.getBoundingInfo().boundingBox.minimum.y * this.mesh.scaling.y),
      (item.position.z + ((depth - 1) * metresPerCell) / 2) * 100,
    );
  }

  public dispose(): void {
    this.debug.dispose();
    this.mesh.dispose();
    this.material?.dispose();
  }
}
