import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { Color3 } from '@babylonjs/core/Maths/math.color';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { TransportViews } from './transport-views';
import { Simulation } from '@simulation/simulation';
import { editableView } from '../../testing/editable-view';
import { emptyTransport } from '@content/transport';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { machineGeometry, syncJunctionDirections } from './machine-geometry';

function fixture() {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    turns: [string, string][] = [],
    views = new TransportViews(scene, (id, turn) => turns.push([id, turn]));
  const sim = new Simulation({
    version: 1,
    id: 'transport-view',
    grid: { origin: { x: 0, z: 0 }, columns: 3, rows: 3, metresPerCell: 2 },
    terrain: Array<string>(9).fill('soil'),
    spawn: { x: 1, y: 0, z: 1 },
    deposits: [],
    blockers: [],
  });
  const view = editableView(sim.view);
  sim.dispose();
  view.buildings = [
    {
      id: 'belt',
      buildingId: 'conveyor',
      cell: { column: 3, row: 3 },
      position: { x: 3.5, y: 0, z: 3.5 },
      rotation: 1,
      footprint: { width: 1, depth: 1 },
    },
  ];
  view.factory!.transport = {
    connections: [],
    segments: [
      { id: 'belt', ...emptyTransport(), units: [{ item: 'plate', lane: 0, arrives: 3 }] },
    ],
    jams: [],
  };
  return {
    scene,
    views,
    view,
    turns,
    dispose: () => {
      views.dispose();
      scene.dispose();
      engine.dispose();
    },
  };
}

function network() {
  const f = fixture(),
    transport = f.view.factory!.transport!;
  f.view.buildings.push({
    ...structuredClone(f.view.buildings[0]),
    id: 'destination',
    cell: { column: 4, row: 3 },
    position: { x: 4.5, y: 0, z: 3.5 },
  });
  transport.segments.push({ id: 'destination', ...emptyTransport(), units: [] });
  transport.connections.push({
    id: 'edge',
    from: 'belt',
    output: 'front',
    to: 'destination',
    input: 'back',
  });
  return { ...f, transport };
}

/** Drawn item positions, read from the instance buffer because Babylon caches its matrix list. */
function items(scene: Scene, item = 'plate'): number[][] {
  const mesh = scene.getMeshByName(`transit:${item}`) as Mesh | null;
  if (!mesh) return [];
  const { matrixData } = mesh._thinInstanceDataStorage;
  return Array.from({ length: mesh.thinInstanceCount }, (_, index) => [
    ...matrixData!.slice(index * 16 + 12, index * 16 + 15),
  ]);
}

/** Each drawn shape as its points and colour, skipping the empty slots of removed shapes. */
function shapes(scene: Scene, name: string, points: number) {
  const mesh = scene.getMeshByName(name);
  const positions = [...(mesh?.getVerticesData('position') ?? [])];
  const colors = [...(mesh?.getVerticesData('color') ?? [])];
  const found: { points: number[]; color: string }[] = [];
  for (let slot = 0; slot * points * 3 < positions.length; slot++) {
    const part = positions.slice(slot * points * 3, (slot + 1) * points * 3);
    const [r, g, b] = colors.slice(slot * points * 4);
    if (part.some(Boolean))
      found.push({ points: part, color: new Color3(r, g, b).toHexString().toLowerCase() });
  }
  return found;
}

const arrows = (scene: Scene) => shapes(scene, 'transport-arrows', 5);

const marks = (scene: Scene) => shapes(scene, 'transport-waiting', 4);

it('projects bounded transit with directional cues and clears resources after world replacement/disposal', () => {
  const { scene, views, view, dispose } = fixture();
  try {
    views.sync(view);
    const mesh = scene.getMeshByName('transit:plate')!;
    expect(items(scene)).toEqual([[340, 55, 350]]);
    expect(mesh.isPickable).toBe(false);
    expect(arrows(scene)).toHaveLength(1);
    // The item moves as time passes, without a new record.
    view.tick = 3;
    views.sync(view);
    expect(scene.getMeshByName('transit:plate')).toBe(mesh);
    expect(items(scene)).toEqual([[400, 55, 350]]);
    view.factory!.transport!.segments = [];
    views.sync(view);
    expect(items(scene)).toEqual([]);
    expect(mesh.isEnabled()).toBe(false);
    expect(arrows(scene)).toEqual([]);
    views.dispose();
    expect(scene.materials.filter((m) => m.name.startsWith('transit-material:'))).toHaveLength(0);
  } finally {
    dispose();
  }
});

it('reports the turn of every published belt', () => {
  const { views, view, turns, dispose } = fixture();
  try {
    view.factory!.transport!.segments[0].turn = 'left';
    views.sync(view);
    expect(turns).toEqual([['belt', 'left']]);
  } finally {
    dispose();
  }
});

it('shows only the two open ends of a pipe elbow', () => {
  const { scene, dispose } = fixture();
  try {
    const root = machineGeometry(
      scene,
      'pipe',
      'elbow',
      new StandardMaterial('pipe', scene),
      false,
      'right',
    );
    expect(
      root
        .getChildMeshes()
        .filter((mesh) => mesh.name.startsWith('elbow:water-both-'))
        .map((mesh) => mesh.name)
        .sort(),
    ).toEqual(['elbow:water-both-back', 'elbow:water-both-right']);
    expect(scene.getMeshByName('elbow:water-pipe')?.getTotalVertices()).toBeGreaterThan(100);
  } finally {
    dispose();
  }
});

it('keeps the junction north marker and overflow arrow in world directions after rotation', () => {
  const { scene, dispose } = fixture();
  try {
    const root = machineGeometry(
      scene,
      'pipe-junction',
      'junction',
      new StandardMaterial('pipe', scene),
    );
    root.rotation.y = Math.PI / 2;
    syncJunctionDirections(root, 1, 'south');
    root.computeWorldMatrix(true);
    const north = scene.getMeshByName('junction:north-marker')!;
    const arrow = scene.getMeshByName('junction:overflow-arrow')!;
    north.computeWorldMatrix(true);
    arrow.computeWorldMatrix(true);
    expect(north.getAbsolutePosition().z).toBeCloseTo(47);
    expect(arrow.getAbsolutePosition().z).toBeCloseTo(-26);
    expect(arrow.isEnabled()).toBe(true);
    expect(scene.getMeshByName('junction:water-both-right')!.isEnabled()).toBe(false);
    syncJunctionDirections(root, 1);
    expect(arrow.isEnabled()).toBe(false);
    expect(scene.getMeshByName('junction:water-both-right')!.isEnabled()).toBe(true);
  } finally {
    dispose();
  }
});

it('projects a side-loaded item from its actual entry edge', () => {
  const { scene, views, view, dispose } = fixture();
  try {
    const unit = view.factory!.transport!.segments[0].units[0];
    unit.entry = 'right';
    unit.arrives = 5;
    views.sync(view);
    expect(items(scene)[0][0]).toBe(350);
    expect(items(scene)[0][2]).toBe(300);
    view.tick = 5;
    views.sync(view);
    expect(items(scene)[0][0]).toBe(400);
    expect(items(scene)[0][2]).toBe(350);
  } finally {
    dispose();
  }
});

it('keeps every item when a belt network outgrows its first buffer', () => {
  const { scene, views, view, dispose } = fixture();
  try {
    const [belt] = view.buildings;
    const [segment] = view.factory!.transport!.segments;
    view.buildings = Array.from({ length: 40 }, (_, row) => ({
      ...belt,
      id: `belt-${row}`,
      position: { ...belt.position, z: row + 0.5 },
    }));
    view.factory!.transport!.segments = view.buildings.map(({ id }, index) => ({
      ...segment,
      id,
      units: [{ item: index % 2 ? 'wire' : 'plate', lane: 0, arrives: 5 }],
    }));
    views.sync(view);
    expect(items(scene)).toHaveLength(20);
    expect(items(scene, 'wire').map(([, , z]) => z)).toEqual(
      Array.from({ length: 20 }, (_, index) => (index * 2 + 1.5) * 100),
    );
    expect(arrows(scene)).toHaveLength(40);
    expect(scene.meshes).toHaveLength(3);
  } finally {
    dispose();
  }
});

it('draws exit arrows and waiting marks at the height of the ground under each belt', () => {
  const { scene, views, view, transport, dispose } = network();
  try {
    transport.segments[0].status = 'disconnected';
    views.sync(view);

    const heights = () => ({
      arrows: arrows(scene).map(({ points }) => [points[1], points[4]]),
      marks: marks(scene).map(({ points }) => points[1]),
    });

    const level = heights();
    for (const building of view.buildings) building.position.y = 68;
    views.sync(structuredClone(view));
    const raised = heights();
    expect(raised.arrows.flat().map((y) => y - 6800)).toEqual(level.arrows.flat());
    expect(raised.marks.map((y) => y - 6800)).toEqual(level.marks);
  } finally {
    dispose();
  }
});

it('recolours arrows for status changes without uploading their shape again', () => {
  const { scene, views, view, transport, dispose } = network();
  try {
    views.sync(view);
    const mesh = scene.getMeshByName('transport-arrows')!;
    const upload = vi.spyOn(mesh, 'updateVerticesData');
    const before = arrows(scene).map((arrow) => arrow.points);
    expect(before).toHaveLength(3);
    for (const status of [
      'moving',
      'idle',
      'blocked',
      'disconnected',
      'incompatible',
      'moving',
      'blocked',
      'idle',
    ] as const) {
      transport.segments[0].status = status;
      // Worker publications supply fresh detached objects, even when geometry is unchanged.
      views.sync(structuredClone(view));
      const blocked = ['blocked', 'disconnected', 'incompatible'].includes(status);
      expect(scene.getMeshByName('transport-arrows')).toBe(mesh);
      expect(arrows(scene).map((arrow) => arrow.points)).toEqual(before);
      expect(arrows(scene).filter((arrow) => arrow.color === '#f4c46f')).toHaveLength(+blocked);
      expect(marks(scene)).toEqual(
        blocked
          ? [{ points: [332, 80, 332, 368, 80, 368, 332, 80, 368, 368, 80, 332], color: '#f4c46f' }]
          : [],
      );
    }
    expect(upload.mock.calls.every(([kind]) => kind === 'color')).toBe(true);
    views.dispose();
    expect(scene.meshes).toHaveLength(0);
  } finally {
    dispose();
  }
});

it('moves arrows and waiting marks with replaced buildings, then releases removed topology', () => {
  const { scene, views, view, transport, dispose } = network();

  const starts = () => arrows(scene).map((arrow) => arrow.points.slice(0, 6));

  try {
    transport.segments[1].status = 'blocked';
    views.sync(view);

    // A replacement world can reuse IDs with different positions, rotations and routes.
    view.buildings[1].cell = { column: 3, row: 4 };
    view.buildings[1].position = { x: 3.5, y: 0, z: 4.5 };
    view.buildings[1].rotation = 0;
    transport.segments[0].turn = 'left';
    transport.connections[0].output = 'left';
    views.sync(structuredClone(view));
    expect(starts()).toHaveLength(3);
    expect(starts()).toContainEqual([350, 55, 382, 350, 55, 418]);
    expect(starts()).toContainEqual([350, 55, 450, 350, 75, 500]);
    expect(starts()).toContainEqual([350, 55, 350, 350, 75, 400]);
    expect(marks(scene)[0].points.slice(0, 3)).toEqual([332, 80, 432]);

    transport.connections = [];
    views.sync(view);
    expect(starts()).toHaveLength(2);

    view.factory = undefined;
    views.sync(view);
    expect(arrows(scene)).toEqual([]);
    expect(marks(scene)).toEqual([]);
  } finally {
    dispose();
  }
});
