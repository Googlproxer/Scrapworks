import type { Scene } from '@babylonjs/core/scene';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { BuildingView, WorldView } from '@contracts/world';
import type { MaterialPort, TransportSummary } from '@contracts/transport';
import { lanePort, materialPorts, transportTravelTicks } from '@content/transport';
import { buildingPort } from '@content/machinery-spatial';
import { LineBatch } from './line-batch';
import { positionConveyorExit } from './port-marker';
import { TransitItems } from './transit-items';

type Segment = TransportSummary['segments'][number];

interface Arrow {
  readonly start: Vector3;
  readonly end: Vector3;
  readonly blocked: boolean;
}

const endpoint = (b: BuildingView, port: MaterialPort, inset = 0) => {
  const { position: p, direction: d } = buildingPort(b, port)!;
  return new Vector3(p.x * 100 - d.column * inset, p.y * 100, p.z * 100 - d.row * inset);
};

const activeColor = Color3.FromHexString('#9ee1ce');
const waitingColor = Color3.FromHexString('#f4c46f');

/** Bounded projections only. Drawn items and arrows never own or modify logical material. */
export class TransportViews {
  private readonly items: TransitItems;
  private readonly arrows: LineBatch;
  private readonly waiting: LineBatch;
  private readonly drawn = new Map<string, Arrow>();
  private readonly marked = new Map<string, BuildingView>();

  public constructor(
    scene: Scene,
    /** The marker on a conveyor's exit, which moves to the side its belt turns towards. */
    private readonly exitMarker: (id: string) => AbstractMesh | undefined = () => undefined,
  ) {
    this.items = new TransitItems(scene);
    this.arrows = new LineBatch('transport-arrows', scene, 5, [0, 1, 1, 2, 2, 3, 3, 4]);
    this.waiting = new LineBatch('transport-waiting', scene, 4, [0, 1, 2, 3]);
  }

  public sync(view: WorldView): void {
    const transport = view.factory?.transport;
    const buildings = new Map(view.buildings.map((b) => [b.id, b]));
    const arrows = new Set<string>();
    const waiting = new Set<string>();

    for (const edge of transport?.connections ?? []) {
      const a = buildings.get(edge.from);
      const b = buildings.get(edge.to);
      if (!a || !b) continue;
      arrows.add(edge.id);
      this.syncArrow(edge.id, endpoint(a, edge.output, 18), endpoint(b, edge.input, 18));
    }

    this.items.begin();
    for (const segment of transport?.segments ?? []) {
      const b = buildings.get(segment.id);
      if (!b) continue;
      const sorter = b.buildingId === 'sorter';
      if (!sorter) {
        const marker = this.exitMarker(segment.id);
        if (marker) positionConveyorExit(marker, segment.turn);
      }
      this.syncItems(b, segment, view.stepSeconds);

      const blocked = ['blocked', 'disconnected', 'incompatible'].includes(segment.status);
      if (blocked) {
        waiting.add(segment.id);
        this.syncWaiting(b);
      }
      const { x, z } = b.position;
      for (const port of materialPorts(b.buildingId, segment.turn).output) {
        const id = `${segment.id}:${port}`;
        const end = endpoint(b, port);
        end.y += sorter ? 120 : 20;
        arrows.add(id);
        this.syncArrow(id, new Vector3(x * 100, sorter ? 155 : 55, z * 100), end, blocked);
      }
    }
    this.items.end();

    for (const id of this.drawn.keys())
      if (!arrows.has(id)) {
        this.arrows.remove(id);
        this.drawn.delete(id);
      }
    for (const id of this.marked.keys())
      if (!waiting.has(id)) {
        this.waiting.remove(id);
        this.marked.delete(id);
      }
    this.arrows.flush();
    this.waiting.flush();
  }

  private syncItems(b: BuildingView, segment: Segment, stepSeconds: number): void {
    if (!segment.units.length) return;
    const sorter = b.buildingId === 'sorter';
    const travel = transportTravelTicks(segment.turn, stepSeconds, b.rise);
    for (const [index, unit] of segment.units.entries()) {
      const start = endpoint(b, unit.entry ?? 'back');
      const end = endpoint(
        b,
        sorter ? lanePort(unit.lane) : materialPorts('conveyor', segment.turn).output[0],
      );
      const progress = unit.progress / travel;
      let position: Vector3;
      if (sorter || unit.entry) {
        // Sorted and side-fed items pass through the middle before turning to their exit.
        if (sorter) start.y = end.y = b.position.y * 100 + 150;
        const centre = new Vector3(b.position.x * 100, start.y, b.position.z * 100);
        position =
          progress < 0.5
            ? Vector3.Lerp(start, centre, progress * 2)
            : Vector3.Lerp(centre, end, (progress - 0.5) * 2);
      } else position = Vector3.Lerp(start, end, progress);
      // Held units remain visibly countable without inventing physical spacing/collisions.
      position.y += Math.floor(index / 3) * 15;
      this.items.add(unit.item, position);
    }
  }

  private syncWaiting(b: BuildingView): void {
    // Packets keep unchanged buildings, so a new record is the only way a mark can have moved.
    if (this.marked.get(b.id) === b) return;
    this.marked.set(b.id, b);
    const x = b.position.x * 100;
    const y = b.buildingId === 'sorter' ? 180 : 80;
    const z = b.position.z * 100;
    this.waiting.set(
      b.id,
      [
        new Vector3(x - 18, y, z - 18),
        new Vector3(x + 18, y, z + 18),
        new Vector3(x - 18, y, z + 18),
        new Vector3(x + 18, y, z - 18),
      ],
      waitingColor,
    );
  }

  private syncArrow(id: string, start: Vector3, end: Vector3, blocked = false): void {
    const previous = this.drawn.get(id);
    const color = blocked ? waitingColor : activeColor;
    if (previous && previous.start.equals(start) && previous.end.equals(end)) {
      if (previous.blocked === blocked) return;
      this.arrows.recolour(id, color);
    } else {
      const direction = end.subtract(start).normalize();
      const side = new Vector3(direction.z, 0, -direction.x);
      const tip = end.subtract(direction.scale(18));
      this.arrows.set(
        id,
        [start, end, tip.add(side.scale(12)), end, tip.subtract(side.scale(12))],
        color,
      );
    }
    this.drawn.set(id, { start, end, blocked });
  }

  public dispose(): void {
    this.items.dispose();
    this.arrows.dispose();
    this.waiting.dispose();
    this.drawn.clear();
    this.marked.clear();
  }
}
