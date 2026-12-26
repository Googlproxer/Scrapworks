import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { QuarterTurn, WorldDefinition, WorldPosition, WorldView } from '@contracts/world';
import {
  cellCenter,
  cellKey,
  constructionGrid,
  depositCell,
  foundationPosition,
} from '@core/world-grid';
import { placementAnchor } from '@content/machinery-spatial';
import { isExtractor } from '@contracts/factory';
import { terrainHeight } from '@core/world-terrain';
import { makeBuilding } from '@simulation/construction';
import { actionPressed } from '../input/action-state';
import { PresentationBehavior } from '../lifecycle/presentation-behavior';
import type { SelectionController } from './selection-controller';
import type { WorldFrame } from './world-frame';
import { isMachineKind } from '@content/factory';
import { pipePlacement } from '@content/environment';
import { conveyorPlacement, isTransportKind } from '@content/transport';
import type { ConveyorTurn, TransportSummary } from '@contracts/transport';
import {
  fitShorelineAttachment,
  machineGeometry,
  syncJunctionDirections,
} from './machine-geometry';
import type { GridCell } from '@contracts/world';
import { isVehicleModel } from '@contracts/vehicle';
import type { Material } from '@babylonjs/core/Materials/material';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { BUGGY_REST_HEIGHT, buggyGeometry } from './buggy-geometry';

/** The buggy resting on its 2 × 3 m deployment footprint, measured from the anchor cell. */
function vehiclePreview(scene: Scene, material: Material): Mesh {
  const root = new Mesh('placement-preview', scene);
  const { root: buggy } = buggyGeometry(scene, 'placement-preview', material);
  buggy.parent = root;
  buggy.position.set(50, BUGGY_REST_HEIGHT, 100);
  for (const mesh of root.getChildMeshes(false)) mesh.isPickable = false;
  return root;
}

import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import { powerTerminal, powerWire, powerWirePoints } from './power-wire';
import { inclineSegment, positionConveyorExit } from './port-marker';

export class PlacementController extends PresentationBehavior {
  private building = false;
  private rotation: QuarterTurn = 0;
  private preview?: Mesh;
  private previewPipeTurn: ConveyorTurn = 'straight';
  private readonly material?: StandardMaterial;
  private key = '';
  private geometryKey = 'legacy';
  private deposits?: WorldView['deposits'];
  private buildings?: WorldView['buildings'];
  private connections?: NonNullable<WorldView['factory']>['connections'];
  private segments?: TransportSummary['segments'];
  private anchor?: { id: string; cell: GridCell };
  private wire?: LinesMesh;
  private gridLines?: LinesMesh;
  private gridArea = '';
  private footprintLines: LinesMesh[] = [];
  private footprintKey = '';
  private selectionKey = '';
  private feedback?: ReturnType<NonNullable<WorldFrame['options']['placement']>['preview']>;

  public constructor(
    node: TransformNode,
    private readonly definition: WorldDefinition,
    private readonly selection: SelectionController,
    private readonly frame: WorldFrame,
  ) {
    super(node, node.getScene(), frame.scriptOptions, 'PlacementController');
    if (!frame.options.placement) return;
    this.material = new StandardMaterial('placement-feedback', this.scene);
    this.preview = machineGeometry(
      this.scene,
      'test-building',
      'placement-preview',
      this.material,
      false,
    );
    this.preview.name = 'placement-preview';
    this.preview.setEnabled(false);
    this.material.specularColor = Color3.Black();
    this.material.alpha = 0.45;
    this.preview.material = this.material;
  }

  protected override onUpdate(): void {
    if (!this.frame.options.placement) return;
    if (!this.frame.active) this.building = false;
    else if (actionPressed(this.frame.input, 'build')) this.building = !this.building;
    if (actionPressed(this.frame.input, 'cancel') || actionPressed(this.frame.input, 'deconstruct'))
      this.building = false;
    if (!this.building) this.clearAnchor();
    this.frame.placing = this.building && this.frame.active;
  }

  protected override onLateUpdate(): void {
    const { input, active, options, view } = this.frame;
    const placement = options.placement;
    if (!this.preview || !placement) return;
    if (!active || !this.building || !view) {
      this.clearAnchor();
      this.preview.setEnabled(false);
      this.gridLines?.setEnabled(false);
      for (const line of this.footprintLines) line.setEnabled(false);
      if (this.key) options.placementFeedback.next(null);
      this.key = '';
      return;
    }
    this.showConstructionGrid();
    const current = placement.current?.();
    if (placement.current && !current) {
      this.clearAnchor();
      this.preview.setEnabled(false);
      for (const line of this.footprintLines) line.setEnabled(false);
      if (this.key !== 'unassigned') {
        this.key = 'unassigned';
        options.placementFeedback.next({ valid: false, reason: 'unavailable' });
        this.frame.validateOwnership();
      }
      return;
    }
    const geometryKey = current?.key ?? 'legacy';
    const selectionKey = `${geometryKey}:${current?.slot}:${view.worldId}:${view.worldGeneration}`;
    if (
      selectionKey !== this.selectionKey ||
      (this.anchor && !view.buildings.some((b) => b.id === this.anchor!.id))
    ) {
      this.clearAnchor();
      this.selectionKey = selectionKey;
    }
    if (geometryKey !== this.geometryKey) {
      this.preview.dispose();
      this.previewPipeTurn = 'straight';
      this.preview =
        isMachineKind(geometryKey) || isTransportKind(geometryKey)
          ? machineGeometry(this.scene, geometryKey, 'placement-preview', this.material!, false)
          : isVehicleModel(geometryKey)
            ? vehiclePreview(this.scene, this.material!)
            : geometryKey === 'power-connection'
              ? MeshBuilder.CreateSphere(
                  'placement-preview',
                  { diameter: 30, segments: 8 },
                  this.scene,
                )
              : machineGeometry(
                  this.scene,
                  'test-building',
                  'placement-preview',
                  this.material!,
                  false,
                );
      this.preview.name = 'placement-preview';
      this.preview.material = this.material!;
      this.preview.isPickable = false;
      this.geometryKey = geometryKey;
    }
    const connecting = geometryKey === 'power-connection';
    if (!connecting) {
      const turn =
        Number(actionPressed(input, 'rotatePlacement')) -
        Number(actionPressed(input, 'rotatePlacementBack'));
      this.rotation = ((this.rotation + turn + 4) % 4) as QuarterTurn;
    }
    const cell = this.anchorUnderCursor(this.rotation);
    const cancelling =
      connecting &&
      !!cell &&
      this.anchor?.cell.column === cell.column &&
      this.anchor.cell.row === cell.row;
    const hasStock = current ? view.inventory[current.key] > 0 : true;
    const hasCable = view.inventory['power-connection'] > 0;
    const key = `${selectionKey}:${this.anchor?.id}:${hasStock}:${hasCable}:${cell?.column}:${cell?.row}:${this.rotation}:${view.player.position.x}:${view.player.position.z}`;
    if (
      key !== this.key ||
      this.deposits !== view.deposits ||
      this.buildings !== view.buildings ||
      (geometryKey === 'conveyor' && this.segments !== view.factory?.transport?.segments) ||
      (connecting && this.connections !== view.factory?.connections)
    ) {
      this.key = key;
      this.deposits = view.deposits;
      this.buildings = view.buildings;
      this.connections = view.factory?.connections;
      this.segments = view.factory?.transport?.segments;
      this.feedback = cancelling
        ? { valid: true, reason: null, cells: [cell!] }
        : cell
          ? placement.preview(cell, this.rotation, this.anchor?.id)
          : undefined;
      options.placementFeedback.next({
        valid: this.feedback?.valid ?? false,
        reason: this.feedback ? this.feedback.reason : 'invalid-cell',
        ...(connecting
          ? {
              connection: cancelling
                ? ('cancel' as const)
                : this.anchor
                  ? ('end' as const)
                  : ('start' as const),
            }
          : {}),
        ...(this.feedback?.link
          ? { pylon: hasCable ? ('joins' as const) : ('needs-cable' as const) }
          : {}),
      });
      this.frame.validateOwnership();
    }
    this.showFootprint(connecting, isExtractor(geometryKey) ? view.deposits : []);
    this.showPreview(true, this.rotation, this.feedback?.valid ?? false);
    if (this.feedback?.valid)
      this.frame.modePrompt = { action: 'act', verb: connecting ? 'connect' : 'place' };
    if (cell && (actionPressed(input, 'confirm') || actionPressed(input, 'act'))) {
      if (!connecting) placement.place(cell, this.rotation);
      else if (cancelling) this.clearAnchor();
      else if (this.feedback?.valid) {
        if (this.anchor) {
          placement.place(cell, this.rotation, this.anchor.id);
          this.frame.validateOwnership();
          this.clearAnchor();
        } else {
          const target = view.buildings.find(
            (b) =>
              isMachineKind(b.buildingId) &&
              b.cell.column === cell.column &&
              b.cell.row === cell.row,
          );
          if (target) this.anchor = { id: target.id, cell: { ...cell } };
        }
      }
    }
    this.frame.validateOwnership();
  }

  private anchorUnderCursor(rotation: QuarterTurn): GridCell | null {
    const cursor = this.selection.cell;
    const kind = this.geometryKey;
    return cursor && (isMachineKind(kind) || isTransportKind(kind))
      ? placementAnchor(kind, cursor, rotation)
      : cursor;
  }

  public showPreview(enabled: boolean, rotation: QuarterTurn, valid: boolean): void {
    if (!this.preview || !this.material) return;
    const cell = this.anchorUnderCursor(rotation);
    this.preview.setEnabled(enabled && !!cell);
    if (!cell) {
      this.wire?.setEnabled(false);
      return;
    }
    const pose = this.feedback?.pose;
    const centre =
      pose?.position ??
      (isMachineKind(this.geometryKey) ||
      isTransportKind(this.geometryKey) ||
      this.geometryKey === 'test-building'
        ? makeBuilding(this.definition, 'placement-preview', this.geometryKey, cell, rotation)
            .position
        : foundationPosition(constructionGrid(this.definition.grid), cell));
    const hint = this.frame.options.guidance?.();
    const guided = hint?.kind === 'placement' && hint.item === this.geometryKey;
    this.material.emissiveColor.set(guided ? 0.2 : 0, guided ? 0.13 : 0, 0);
    if (this.geometryKey === 'power-connection') {
      const view = this.frame.view!;
      const target = view.buildings.find(
        (b) => b.cell.column === cell.column && b.cell.row === cell.row,
      );
      const endpoint = target
        ? powerTerminal(target)
        : new Vector3(centre.x * 100, 100, centre.z * 100);
      this.preview.position.copyFrom(endpoint);
      this.preview.rotation.y = 0;
      this.material.diffuseColor = valid
        ? new Color3(0.1, 0.8, 0.45)
        : new Color3(0.95, 0.16, 0.13);
      const source = view.buildings.find((b) => b.id === this.anchor?.id);
      if (source && source.id !== target?.id) {
        const points = target
          ? powerWire(source, target)
          : powerWirePoints(powerTerminal(source), endpoint);
        this.preview.position.copyFrom(points[points.length - 1]);
        this.showWire(points, enabled);
      } else this.wire?.setEnabled(false);
      return;
    }
    const pipe =
      this.geometryKey === 'pipe'
        ? pose?.turn
          ? { turn: pose.turn, rotation: pose.rotation }
          : pipePlacement(
              {
                id: 'placement-preview',
                buildingId: 'pipe',
                cell,
                rotation,
                position: centre,
                footprint: { width: 1, depth: 1 },
              },
              (neighbour) => this.selection.buildingAt(neighbour),
            )
        : undefined;
    if (pipe && pipe.turn !== this.previewPipeTurn) {
      this.preview.dispose();
      this.preview = machineGeometry(
        this.scene,
        'pipe',
        'placement-preview',
        this.material,
        false,
        pipe.turn,
      );
      this.preview.name = 'placement-preview';
      this.preview.setEnabled(enabled);
      this.previewPipeTurn = pipe.turn;
    }
    this.preview.position.set(centre.x * 100, centre.y * 100, centre.z * 100);
    inclineSegment(this.preview, pose?.rise);
    const belt =
      this.geometryKey === 'conveyor'
        ? pose?.turn
          ? { turn: pose.turn, rotation: pose.rotation }
          : conveyorPlacement(
              cell,
              rotation,
              (neighbour) => this.selection.buildingAt(neighbour),
              (id) =>
                this.frame.view?.factory?.transport?.segments.find((segment) => segment.id === id)
                  ?.turn ?? 'straight',
            )
        : undefined;
    if (belt) {
      const outlet = this.scene.getMeshByName('placement-preview:output-port-front');
      if (outlet) positionConveyorExit(outlet, belt.turn);
    }
    const orientation = pose?.rotation ?? belt?.rotation ?? pipe?.rotation ?? rotation;
    this.preview.rotation.y = (orientation * Math.PI) / 2;
    if (this.geometryKey === 'pipe-junction') syncJunctionDirections(this.preview, orientation);
    if (this.geometryKey === 'water-pump' || this.geometryKey === 'water-return') {
      const suggested = makeBuilding(
        this.definition,
        'placement-preview',
        this.geometryKey,
        cell,
        orientation,
      );
      fitShorelineAttachment(this.preview, this.definition, { ...suggested, position: centre });
    }
    this.material.diffuseColor = valid ? new Color3(0.1, 0.8, 0.45) : new Color3(0.95, 0.16, 0.13);
    this.showPylonLink(enabled, centre);
  }

  /** The cable that placing this pylon would add, or nothing when the bag holds none. */
  private showPylonLink(enabled: boolean, position: WorldPosition): void {
    const view = this.frame.view;
    const link = this.feedback?.link;
    const neighbour =
      link && view && view.inventory['power-connection'] > 0
        ? view.buildings.find((building) => building.id === link)
        : undefined;
    if (neighbour) this.showWire(powerWire(neighbour, { ...neighbour, position }), enabled);
    else this.wire?.setEnabled(false);
  }

  private showWire(points: Vector3[], enabled: boolean): void {
    this.wire = MeshBuilder.CreateLines(
      'power-connection-preview',
      { points, updatable: true, instance: this.wire },
      this.scene,
    );
    this.wire.color.copyFrom(this.material!.diffuseColor);
    this.wire.isPickable = false;
    this.wire.setEnabled(enabled);
  }

  protected override onDestroy(): void {
    this.gridLines?.dispose();
    for (const line of this.footprintLines) line.dispose();
    this.wire?.dispose();
    this.preview?.dispose();
    this.material?.dispose();
  }

  private showConstructionGrid(): void {
    const grid = constructionGrid(this.definition.grid);
    if (this.definition.landscape) {
      const cell = this.selection.cell;
      if (!cell) {
        this.gridLines?.setEnabled(false);
        return;
      }
      const column = Math.floor(cell.column / 4) * 4;
      const row = Math.floor(cell.row / 4) * 4;
      const area = `${column},${row}`;
      if (this.gridArea !== area) {
        this.gridArea = area;
        this.gridLines?.dispose();
        const minColumn = Math.max(0, column - 4),
          maxColumn = Math.min(grid.columns, column + 8);
        const minRow = Math.max(0, row - 4),
          maxRow = Math.min(grid.rows, row + 8);

        const point = (c: number, r: number) => {
          const x = grid.origin.x + c,
            z = grid.origin.z + r;
          return new Vector3(x * 100, terrainHeight(this.definition, x, z) * 100 + 1.4, z * 100);
        };

        const lines: Vector3[][] = [];
        for (let c = minColumn; c <= maxColumn; c++)
          lines.push(Array.from({ length: maxRow - minRow + 1 }, (_, i) => point(c, minRow + i)));
        for (let r = minRow; r <= maxRow; r++)
          lines.push(
            Array.from({ length: maxColumn - minColumn + 1 }, (_, i) => point(minColumn + i, r)),
          );
        this.gridLines = MeshBuilder.CreateLineSystem('construction-grid', { lines }, this.scene);
        this.gridLines.color.set(0.38, 0.56, 0.56);
        this.gridLines.alpha = 0.48;
        this.gridLines.isPickable = false;
      }
      this.gridLines?.setEnabled(true);
      return;
    }
    if (!this.gridLines) {
      const { origin, columns, rows } = constructionGrid(this.definition.grid);
      const x = origin.x * 100,
        z = origin.z * 100;
      const lines: Vector3[][] = [];
      for (let c = 0; c <= columns; c++)
        lines.push([new Vector3(x + c * 100, 1, z), new Vector3(x + c * 100, 1, z + rows * 100)]);
      for (let r = 0; r <= rows; r++)
        lines.push([
          new Vector3(x, 1, z + r * 100),
          new Vector3(x + columns * 100, 1, z + r * 100),
        ]);
      this.gridLines = MeshBuilder.CreateLineSystem('construction-grid', { lines }, this.scene);
      this.gridLines.color.set(0.38, 0.56, 0.56);
      this.gridLines.alpha = 0.48;
      this.gridLines.isPickable = false;
    }
    this.gridLines.setEnabled(true);
  }

  private showFootprint(connecting: boolean, deposits: WorldView['deposits']): void {
    const occupied = connecting ? [] : (this.feedback?.cells ?? []);
    const clearance = connecting ? [] : (this.feedback?.clearanceCells ?? []);
    const resources = new Map<string, GridCell>();
    for (const deposit of deposits) {
      if (deposit.quantity <= 0) continue;
      const cell = depositCell(this.definition.grid, deposit);
      if (cell) resources.set(cellKey(cell), cell);
    }
    const cells = [
      ...occupied
        .filter((cell) => !resources.has(cellKey(cell)))
        .map((cell) => ({ cell, color: 'occupied' })),
      ...clearance.map((cell) => ({ cell, color: 'clearance' })),
      ...Array.from(resources.values(), (cell) => ({ cell, color: 'deposit' })),
    ];
    const invalid = new Set((this.feedback?.invalidCells ?? []).map(cellKey));

    const color = (entry: (typeof cells)[number]) =>
      invalid.has(cellKey(entry.cell)) ? 'rejected' : entry.color;

    const key = cells.map((entry) => `${cellKey(entry.cell)}:${color(entry)}`).join(';');
    if (key === this.footprintKey) {
      for (const line of this.footprintLines) line.setEnabled(true);
      return;
    }
    this.footprintKey = key;
    for (const line of this.footprintLines) line.dispose();
    this.footprintLines = [];
    const grid = constructionGrid(this.definition.grid);
    for (const style of ['occupied', 'clearance', 'rejected', 'deposit']) {
      const lines = cells
        .filter((entry) => color(entry) === style)
        .map(({ cell }) => {
          const { x, z } = cellCenter(grid, cell);
          return [
            [-46, -46],
            [-46, 46],
            [46, 46],
            [46, -46],
            [-46, -46],
          ].map(
            ([dx, dz]) =>
              new Vector3(
                x * 100 + dx,
                terrainHeight(this.definition, x + dx / 100, z + dz / 100) * 100 + 2,
                z * 100 + dz,
              ),
          );
        });
      if (!lines.length) continue;
      const line = MeshBuilder.CreateLineSystem('construction-footprint', { lines }, this.scene);
      line.color =
        style === 'rejected'
          ? new Color3(1, 0.22, 0.19)
          : style === 'clearance'
            ? new Color3(0.99, 0.8, 0.32)
            : style === 'deposit'
              ? new Color3(1, 0.93, 0.45)
              : new Color3(0.18, 1, 0.58);
      line.isPickable = false;
      this.footprintLines.push(line);
    }
  }

  private clearAnchor(): void {
    this.anchor = undefined;
    this.wire?.setEnabled(false);
  }
}
