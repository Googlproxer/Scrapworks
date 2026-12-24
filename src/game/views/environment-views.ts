import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { Scene } from '@babylonjs/core/scene';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Camera } from '@babylonjs/core/Cameras/camera';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import type { WorldDefinition, WorldView } from '@contracts/world';
import type { WorldFrame } from './world-frame';
import { terrainBlockedCells } from '@core/terrain-scatter';
import { circleOverlapsCell, sceneToMetres } from '@core/world-grid';
import { buildingCells, clearanceCells } from '@content/machinery-spatial';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import { LayeredTerrain } from '../rendering/terrain/layered-terrain';
import { LandscapeTerrain } from '../rendering/terrain/landscape-terrain';

/** Presentation only: layered land and CC0 scatter, retaining the existing water/fog rules. */
export class EnvironmentViews extends PresentationBehavior {
  private readonly surface?: LayeredTerrain;
  private readonly landscape?: LandscapeTerrain;
  private occupied: ReadonlySet<number> = new Set();
  private readonly emptyHealth = {};
  private buildings?: WorldView['buildings'];
  private deposits?: WorldView['deposits'];
  private waterLines?: LinesMesh;
  private signature = '';
  private lineEdges?: readonly unknown[];
  private publication = -1;
  private generation = -1;

  public constructor(
    private readonly owner: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly frame: WorldFrame,
    private readonly playerCamera: Camera,
  ) {
    super(owner, owner.getScene(), frame.scriptOptions, 'EnvironmentViews');
    if (definition.landscape) {
      this.landscape = new LandscapeTerrain(owner, definition);
      this.occupied = this.blocked();
      this.landscape.update(definition.spawn, this.emptyHealth, this.occupied);
    } else {
      this.surface = new LayeredTerrain(owner, definition);
      this.surface.update(
        definition.terrain.map(() => 0),
        this.blocked(),
      );
    }
  }

  private blocked(view?: WorldView): Set<number> {
    const definition = this.definition,
      grid = definition.grid;
    const occupied = terrainBlockedCells(definition, [
      ...definition.blockers,
      ...(view?.deposits ?? definition.deposits),
      ...(definition.landscape ? [] : (view?.buildings ?? [])),
    ]);
    if (definition.landscape) {
      // Map real 1 m occupied cells and port clearances onto the authored terrain lattice.
      for (const building of view?.buildings ?? []) {
        for (const cell of [...buildingCells(building), ...clearanceCells(building)]) {
          const col = Math.floor(cell.column / grid.metresPerCell);
          const row = Math.floor(cell.row / grid.metresPerCell);
          if (col >= 0 && col < grid.columns && row >= 0 && row < grid.rows)
            occupied.add(row * grid.columns + col);
        }
      }
    }
    for (const body of view?.bodies ?? definition.bodies ?? []) {
      const shape = body.collision;
      const radius =
        shape.shape === 'cylinder' ? shape.radius : Math.hypot(shape.width, shape.depth) / 2;
      const firstX = Math.max(
        0,
        Math.floor((body.position.x - radius - grid.origin.x) / grid.metresPerCell),
      );
      const lastX = Math.min(
        grid.columns - 1,
        Math.floor((body.position.x + radius - grid.origin.x) / grid.metresPerCell),
      );
      const firstZ = Math.max(
        0,
        Math.floor((body.position.z - radius - grid.origin.z) / grid.metresPerCell),
      );
      const lastZ = Math.min(
        grid.rows - 1,
        Math.floor((body.position.z + radius - grid.origin.z) / grid.metresPerCell),
      );
      for (let row = firstZ; row <= lastZ; row++)
        for (let column = firstX; column <= lastX; column++)
          if (circleOverlapsCell(grid, body.position, radius, { row, column }))
            occupied.add(row * grid.columns + column);
    }
    return occupied;
  }

  protected override onUpdate(): void {
    const view = this.frame.view,
      environment = view?.factory?.environment;
    if (this.landscape) {
      if (this.buildings !== view?.buildings || this.deposits !== view?.deposits) {
        this.buildings = view?.buildings;
        this.deposits = view?.deposits;
        this.occupied = this.blocked(view);
      }
      const camera = this.scene.activeCamera;
      const focus =
        camera && camera !== this.playerCamera
          ? sceneToMetres(camera.position)
          : (view?.player.position ?? this.definition.spawn);
      this.landscape.update(
        focus,
        environment?.landscapeHealth?.chunks ?? this.emptyHealth,
        this.occupied,
        environment?.gardens,
      );
    }
    if (!view || !environment) return;
    if (
      view.publication !== undefined &&
      view.publication === this.publication &&
      (view.worldGeneration ?? -1) === this.generation
    )
      return;
    this.publication = view.publication ?? -1;
    this.generation = view.worldGeneration ?? -1;
    if (this.surface) {
      const occupied = this.blocked(view);
      const signature = JSON.stringify([environment.health, [...occupied].sort((a, b) => a - b)]);
      if (signature !== this.signature) {
        this.signature = signature;
        this.surface.update(environment.health, occupied);
      }
    }
    if (environment.connections !== this.lineEdges) {
      this.lineEdges = environment.connections;
      const buildings = new Map(view.buildings.map((building) => [building.id, building]));
      this.waterLines?.dispose();
      this.waterLines = undefined;
      const lines = environment.connections.flatMap((edge) => {
        const a = buildings.get(edge.from),
          b = buildings.get(edge.to);
        return a && b
          ? [
              [
                new Vector3(a.position.x * 100, a.position.y * 100 + 35, a.position.z * 100),
                new Vector3(b.position.x * 100, b.position.y * 100 + 35, b.position.z * 100),
              ],
            ]
          : [];
      });
      if (lines.length) {
        this.waterLines = MeshBuilder.CreateLineSystem('water-connections', { lines }, this.scene);
        this.waterLines.parent = this.owner;
        this.waterLines.color = Color3.FromHexString('#72cde0');
        this.waterLines.isPickable = false;
      }
    }
    const health = environment.average / 100;
    this.scene.fogMode = Scene.FOGMODE_EXP2;
    this.scene.fogDensity =
      0.000018 * (1 - health) + (environment.weather.kind === 'rain' ? 0.000018 : 0);
    this.scene.fogColor = Color3.Lerp(
      new Color3(0.52, 0.45, 0.34),
      new Color3(0.62, 0.74, 0.77),
      health,
    );
  }

  protected override onLateUpdate(): void {
    if (!this.landscape || !this.frame.view) return;
    this.landscape.trees.frame(
      this.scene.activeCamera === this.playerCamera
        ? sceneToMetres(this.playerCamera.position)
        : undefined,
      this.frame.view.player.position,
      this.frame.seconds,
    );
  }

  protected override onDestroy(): void {
    this.waterLines?.dispose();
    this.surface?.dispose();
    this.landscape?.dispose();
    this.scene.fogMode = Scene.FOGMODE_NONE;
  }
}
