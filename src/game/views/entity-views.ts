import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type {
  BuildingView,
  WorldDefinition,
  WorldEntityDefinition,
  WorldView,
} from '@contracts/world';
import { centredDeposit } from '@core/world-grid';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import { Frustum } from '@babylonjs/core/Maths/math.frustum';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import { attachDebugDraw } from '../debug/draw/debug-draw';
import { BuildingBatches } from './building-batches';
import { drawColliders, EntityView } from './entity-view';
import { entityOnScreen } from './entity-on-screen';
import type { WorldFrame } from './world-frame';
import { PhysicsBodyViews } from './physics-body-views';
import { VehicleViews } from './vehicle-views';
import { powerTerminal, powerWirePoints } from './power-wire';
import { TransportViews } from './transport-views';
import { buildingColliders, buildingPort } from '@content/machinery-spatial';
import { FLUID_PORT_HEIGHT } from '@content/environment';

export class EntityViews extends PresentationBehavior {
  /** Everything but the batched buildings, which have no meshes of their own. */
  private readonly entities = new Map<string, EntityView>();
  public readonly batches: BuildingBatches;
  private publication = -1;
  private generation = -1;
  private readonly ground = new Map<string, Mesh>();
  private groundMaterial?: StandardMaterial;
  private groundViews: WorldView['ground'];
  private readonly physics: PhysicsBodyViews;
  private readonly vehicles: VehicleViews;
  private readonly transport: TransportViews;
  private wireKey = '';
  private wireEdges?: readonly unknown[];
  private wireBuildings?: readonly unknown[];
  private waterEdges?: readonly unknown[];
  private waterOverflows?: unknown;
  private waterBuildings?: readonly unknown[];
  private readonly wires = new Map<string, Mesh>();
  private readonly waterCouplers = new Map<string, Mesh>();
  private waterCouplerMaterial?: StandardMaterial;

  public constructor(
    node: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'EntityViews');
    this.physics = new PhysicsBodyViews(this.scene);
    this.vehicles = new VehicleViews(this.scene);
    this.batches = new BuildingBatches(this.scene);
    this.transport = new TransportViews(this.scene, (id, turn) => this.batches.turnBelt(id, turn));
    attachDebugDraw(node, { category: 'collision', space: 'world' }, (draw) => {
      for (const building of this.batches.buildings())
        drawColliders(draw, buildingColliders(building), `${building.id}:`);
    });
    for (const name of ['obstacle', 'player-placeholder'])
      this.scene.getMeshByName(name)?.setEnabled(false);
    this.sync({
      deposits: definition.deposits.map((deposit) => centredDeposit(definition.grid, deposit)),
      buildings: [],
    });
  }

  public values(): IterableIterator<EntityView> {
    return this.entities.values();
  }

  public isOnScreen(id: string, camera: Camera): boolean {
    const mesh = this.entities.get(id)?.mesh;
    if (mesh) return entityOnScreen(camera, mesh);
    const planes = Frustum.GetPlanes(camera.getTransformationMatrix());
    return this.batches.bounds(id)?.isInFrustum(planes) ?? false;
  }

  protected override onUpdate(): void {
    const view = this.frame.view;
    if (!view) return;
    if (
      view.publication !== undefined &&
      view.publication === this.publication &&
      view.worldGeneration === this.generation
    ) {
      this.physics.present(
        this.frame.presentationActive ? this.frame.seconds : 0,
        view.stepSeconds,
      );
      this.vehicles.present(
        this.frame.presentationActive ? this.frame.seconds : 0,
        view.stepSeconds,
      );
      return;
    }
    // Several worker replies can update the cache before the next render frame.
    const reset =
      this.publication < 0 ||
      this.generation !== (view.worldGeneration ?? -1) ||
      (view.publication !== undefined && view.publication !== this.publication + 1);
    this.publication = view.publication ?? -1;
    this.generation = view.worldGeneration ?? -1;
    this.syncWires(view);
    this.syncGround(view);
    this.physics.sync(view, reset || !view.changes || view.changes.full);
    this.physics.present(this.frame.presentationActive ? this.frame.seconds : 0, view.stepSeconds);
    this.vehicles.sync(view, reset || !view.changes || view.changes.full);
    this.vehicles.present(this.frame.presentationActive ? this.frame.seconds : 0, view.stepSeconds);
    if (reset || !view.changes || view.changes.full) {
      this.sync(view);
      this.syncNetworks(view);
      return;
    }
    for (const id of view.changes.removedIds) {
      this.batches.remove(id);
      this.entities.get(id)?.dispose();
      this.entities.delete(id);
    }
    for (const [items, template, building] of [
      [view.changes.deposits ?? [], this.scene.getMeshByName('player-placeholder'), false],
      [view.changes.buildings ?? [], null, true],
    ] as const)
      for (const item of items) this.show(item, building, template);
    this.syncNetworks(view);
  }

  /** Belt exits and junction arrows are part of a building's shape, so buildings come first. */
  private syncNetworks(view: WorldView): void {
    this.transport.sync(view);
    this.syncWater(view);
    this.batches.flush();
  }

  private show(
    item: WorldEntityDefinition,
    building: boolean,
    template: AbstractMesh | null,
  ): void {
    if (building && BuildingBatches.draws((item as BuildingView).buildingId)) {
      this.batches.set(item as BuildingView);
      return;
    }
    const entity = this.entities.get(item.id);
    if (entity && (!building || entity.matchesBuilding(item as BuildingView))) {
      entity.sync(item);
      return;
    }
    entity?.dispose();
    this.entities.set(
      item.id,
      new EntityView(this.scene, item, building, this.definition, template),
    );
  }

  public sync(view: Pick<WorldView, 'deposits' | 'buildings'>): void {
    const ids = new Set<string>();
    for (const [items, template, building] of [
      [this.definition.blockers, this.scene.getMeshByName('obstacle'), false],
      [view.deposits, this.scene.getMeshByName('player-placeholder'), false],
      [view.buildings, null, true],
    ] as const) {
      for (const item of items) {
        ids.add(item.id);
        this.show(item, building, template);
      }
    }
    this.batches.retain(ids);
    for (const [id, entity] of this.entities)
      if (!ids.has(id)) {
        entity.dispose();
        this.entities.delete(id);
      }
  }

  protected override onDestroy(): void {
    for (const wire of this.wires.values()) wire.dispose();
    this.wires.clear();
    for (const coupler of this.waterCouplers.values()) coupler.dispose();
    this.waterCouplers.clear();
    this.waterCouplerMaterial?.dispose();
    this.physics.dispose();
    this.vehicles.dispose();
    this.transport.dispose();
    for (const entity of this.entities.values()) entity.dispose();
    this.entities.clear();
    this.batches.dispose();
    for (const mesh of this.ground.values()) mesh.dispose();
    this.ground.clear();
    this.groundMaterial?.dispose();
  }

  private syncWater(view: WorldView): void {
    const environment = view.factory?.environment;
    // Packets that change none of these keep the same objects.
    if (
      view.buildings === this.waterBuildings &&
      environment?.connections === this.waterEdges &&
      environment?.junctionOverflows === this.waterOverflows
    )
      return;
    this.waterBuildings = view.buildings;
    this.waterEdges = environment?.connections;
    this.waterOverflows = environment?.junctionOverflows;
    for (const building of view.buildings) {
      if (building.buildingId !== 'pipe-junction') continue;
      this.batches.setOverflow(building.id, environment?.junctionOverflows?.[building.id]);
    }
    const ids = new Set<string>();
    const buildings = new Map(view.buildings.map((building) => [building.id, building]));
    for (const edge of environment?.connections ?? []) {
      const from = buildings.get(edge.from);
      const to = buildings.get(edge.to);
      if (!from || !to || from.buildingId === 'pipe' || to.buildingId === 'pipe') continue;
      const a = buildingPort(from, edge.output, FLUID_PORT_HEIGHT)?.position;
      const b = buildingPort(to, edge.input, FLUID_PORT_HEIGHT)?.position;
      if (!a || !b || Math.abs(a.y - b.y) < 1e-9) continue;
      ids.add(edge.id);
      let mesh = this.waterCouplers.get(edge.id);
      if (!mesh) {
        if (!this.waterCouplerMaterial) {
          this.waterCouplerMaterial = new StandardMaterial('water-couplers', this.scene);
          this.waterCouplerMaterial.diffuseColor = Color3.FromHexString('#729fa9');
        }
        mesh = MeshBuilder.CreateCylinder(
          `water-coupler:${edge.id}`,
          { diameter: 18, height: 100, tessellation: 12 },
          this.scene,
        );
        mesh.material = this.waterCouplerMaterial;
        mesh.isPickable = false;
        this.waterCouplers.set(edge.id, mesh);
      }
      mesh.scaling.y = Math.abs(a.y - b.y) + 0.12;
      mesh.position.set(a.x * 100, (a.y + b.y) * 50, a.z * 100);
    }
    for (const [id, mesh] of this.waterCouplers)
      if (!ids.has(id)) {
        mesh.dispose();
        this.waterCouplers.delete(id);
      }
  }

  private syncGround(view: WorldView): void {
    if (view.ground === this.groundViews) return;
    this.groundViews = view.ground;
    const ids = new Set<string>();
    for (const item of view.ground ?? []) {
      ids.add(item.id);
      let mesh = this.ground.get(item.id);
      if (!mesh) {
        this.groundMaterial ??= new StandardMaterial('ground-item-material', this.scene);
        this.groundMaterial.diffuseColor = new Color3(0.75, 0.57, 0.2);
        mesh = MeshBuilder.CreateBox(
          `ground:${item.id}`,
          { width: 35, height: 20, depth: 35 },
          this.scene,
        );
        mesh.material = this.groundMaterial;
        mesh.metadata = { worldEntity: item.id };
        mesh.isPickable = true;
        this.ground.set(item.id, mesh);
      }
      mesh.position.set(item.position.x * 100, item.position.y * 100 + 10, item.position.z * 100);
    }
    for (const [id, mesh] of this.ground)
      if (!ids.has(id)) {
        mesh.dispose();
        this.ground.delete(id);
      }
  }

  private syncWires(view: WorldView): void {
    if (view.buildings === this.wireBuildings && view.factory?.connections === this.wireEdges)
      return;
    this.wireBuildings = view.buildings;
    this.wireEdges = view.factory?.connections;
    const edges = view.factory?.connections ?? [];
    const positions = new Map(view.buildings.map((b) => [b.id, b]));
    const key = JSON.stringify(
      edges.map((e) => [
        e.id,
        positions.get(e.from)?.position,
        positions.get(e.from)?.rotation,
        positions.get(e.to)?.position,
        positions.get(e.to)?.rotation,
      ]),
    );
    if (key === this.wireKey) return;
    this.wireKey = key;
    for (const wire of this.wires.values()) wire.dispose();
    this.wires.clear();
    for (const edge of edges) {
      const a = positions.get(edge.from),
        b = positions.get(edge.to);
      if (!a || !b) continue;
      const wire = MeshBuilder.CreateLines(
        `power:${edge.id}`,
        {
          points: powerWirePoints(powerTerminal(a), powerTerminal(b)),
        },
        this.scene,
      );
      wire.color = new Color3(0.88, 0.75, 0.42);
      wire.isPickable = false;
      this.wires.set(edge.id, wire);
    }
  }
}
