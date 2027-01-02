import { testScenePorts } from '../../testing/game-ports';
import type { PlacementPort } from '@contracts/game-client';
import { AssetContainer } from '@babylonjs/core/assetContainer';
import { ArcRotateCamera } from '@babylonjs/core/Cameras/arcRotateCamera';
import { Engine } from '@babylonjs/core/Engines/engine';
import { Matrix, Vector3 } from '@babylonjs/core/Maths/math.vector';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { Scene } from '@babylonjs/core/scene';
import type { WorldSessionBridge } from '@contracts/game-client';
import type { ActionFrame, ActionState } from '@contracts/input';
import type { WorldDefinition, WorldView } from '@contracts/world';
import { worldFixture } from '../../../tests/support/world-fixture';
import { AuthoredWorldFixture } from '../testing/authored-world-fixture';
import { VirtualCursor } from '../input/virtual-cursor';
import { WorldScene } from './world-scene';
import { debugDrawForScene } from '../debug/draw/debug-draw';
import type { DevelopmentDebugDraw } from '../debug/draw/development-renderer';
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer';
import { GameSession } from '../../../tools/testing/inline-game-session';
import { cellCenter, constructionGrid } from '@core/world-grid';
import { machineAtCell, validatePowerConnection } from '@simulation/power-connection';
import type { ChunkCoordinate, GridCell } from '@contracts/world';
import type { LinesMesh } from '@babylonjs/core/Meshes/linesMesh';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { FreeCam } from '../debug/free-cam';
import { LandscapeTrees } from '../rendering/terrain/landscape-trees';
import { environmentAddress, environmentCell } from '@core/environment-grid';
import { treeSites } from '@core/tree-sites';
import { chunkAt, WORLD_CHUNK_METRES } from '@core/world-terrain';
import { editableView } from '../../testing/editable-view';
import { makeBuilding } from '@simulation/construction';
import { PYLON_SPAN_HEIGHT } from '@content/machinery-spatial';

describe('WorldScene with the exported character and authored scene', () => {
  let fixture: AuthoredWorldFixture;
  let canvas: HTMLCanvasElement;
  let engine: Engine;
  let scene: Scene;
  let assets: AssetContainer;
  let world: WorldScene;
  let camera: ArcRotateCamera;
  let definition: WorldDefinition;
  let session: GameSession;
  let bridge: WorldSessionBridge;
  let placement: PlacementPort;
  let ports: ReturnType<typeof testScenePorts>;
  // Behaviour is measured on the fixed 20 by 20 m map, so retuning the shipped map cannot move it.
  let openDefinition: () => WorldDefinition = flatWorld;
  let prepareScene: () => void = addFlatWorldMeshes;

  function flatWorld(): WorldDefinition {
    return worldFixture();
  }

  /** The shipped scene has neither a flat ground to pick on nor a blocker mesh, so author both. */
  function addFlatWorldMeshes(): void {
    const { columns, rows, metresPerCell } = definition.grid;
    const width = columns * metresPerCell * 100;
    const height = rows * metresPerCell * 100;
    MeshBuilder.CreateGround('ground', { width, height }, scene);
    // The default collider of a one-tile blocker is 2 m square and 1.2 m high.
    MeshBuilder.CreateBox('obstacle', { width: 200, height: 120, depth: 200 }, scene);
  }

  beforeAll(async () => {
    fixture = await AuthoredWorldFixture.load();
    canvas = document.createElement('canvas');
    engine = new Engine(canvas, true);
  }, 30000);

  afterAll(() => {
    engine?.dispose();
    canvas?.remove();
  });

  beforeEach(async () => {
    expect(engine.scenes).toHaveLength(0);
    expect(engine.activeRenderLoops).toHaveLength(0);
    canvas.style.cssText = 'position:fixed;left:73px;top:47px;width:640px;height:480px';
    document.body.append(canvas);
    // Keep compiled shaders, but reset render state and dimensions for each owner.
    engine.wipeCaches(true);
    engine.setHardwareScalingLevel(1);
    engine.resize();
    scene = new Scene(engine);
    assets = await fixture.loadScene(scene);
    assets.addAllToScene();
    definition = openDefinition();
    prepareScene();
    session = new GameSession(definition, { developerFixture: true });
    bridge = {
      initialize: async () => undefined,
      completeFrame: () => undefined,
      suspend: () => session.setPaused(true),
      registerCompletedTickHandler: (handler, order) =>
        session.registerCompletedTickHandler(handler, order),
      frame: (seconds, movement, sprint, active, simulationActive = active) => {
        session.setPaused(!simulationActive);
        session.setMovement(movement, sprint);
        session.advance(seconds);
        return session.view;
      },
      isSimulationActive: () => true,
    };
    placement = {
      place: (cell, rotation) =>
        session.enqueue({ type: 'place', buildingId: 'test-building', cell, rotation }),
      preview: () => ({ valid: true, reason: null, cells: [] }),
    };
    ports = testScenePorts(bridge);
    world = await WorldScene.create(
      scene,
      definition,
      { ...ports, placement, developerFixture: true },
      fixture.loadCharacter,
    );
    expect(scene.activeCamera).toBeInstanceOf(ArcRotateCamera);
    camera = scene.activeCamera as ArcRotateCamera;
    await scene.whenReadyAsync();
    scene.render();
  }, 30000);

  afterEach(() => {
    world?.dispose();
    session?.dispose();
    assets?.dispose();
    scene?.dispose();
    canvas?.remove();
    vi.restoreAllMocks();
    expect(engine.scenes).toHaveLength(0);
    expect(engine.activeRenderLoops).toHaveLength(0);
  });

  function view(overrides: Partial<WorldView> = {}): WorldView {
    return {
      worldId: definition.id,
      tick: 0,
      stepSeconds: 0.05,
      nextEntityId: 1,
      player: { position: definition.spawn, facing: 0, moving: false, sprinting: false },
      inventory: {},
      equipment: [],
      research: [],
      productionTotals: {},
      deposits: definition.deposits,
      buildings: [],
      ...overrides,
    };
  }

  function present(view: WorldView, seconds: number, active: boolean): void {
    world.player.present(view, seconds, active);
    world.entities.sync(view);
    world.camera.follow(seconds);
  }

  function frame(states: Record<string, ActionState>): ActionFrame {
    return { context: 'gameplay', revision: 0, states };
  }

  function render(
    input: ActionFrame,
    seconds: number,
    active = true,
    simulationActive = active,
  ): void {
    world.beginFrame(input, seconds, active, { x: 320, y: 240 }, () => true, simulationActive);
    try {
      scene.render();
    } finally {
      world.endFrame();
    }
  }

  it('settles into animated idle with UI input ownership and freezes clips only for a pausing UI', () => {
    const moving = frame({ move: { kind: 'vector2', value: { x: 1, y: 0 } } });
    for (let i = 0; i < 12; i++) render(moving, 0.05);
    const walk = scene.animationGroups.find((clip) => clip.name === 'Walk')!;
    const idle = scene.animationGroups.find((clip) => clip.name === 'Idle')!;
    expect(walk.animatables[0].weight).toBeGreaterThan(0.9);
    const before = session.readView();
    for (let i = 0; i < 12; i++)
      render({ context: 'ui', revision: 1, states: {} }, 0.05, false, true);
    expect(session.readView().tick).toBeGreaterThan(before.tick);
    expect(session.readView().player.position).toEqual(before.player.position);
    expect(session.readView().player.moving).toBe(false);
    expect(idle.isPlaying).toBe(true);
    expect(idle.animatables[0].weight).toBeGreaterThan(0.99);
    expect(walk.animatables[0].weight).toBeLessThan(0.01);
    const position = world.player.root.position.clone();
    vi.spyOn(bridge, 'isSimulationActive').mockReturnValue(false);
    render({ context: 'ui', revision: 1, states: {} }, 0.1, false, false);
    expect(scene.animationGroups.every((clip) => !clip.isPlaying)).toBe(true);
    expect(world.player.root.position.asArray()).toEqual(position.asArray());
  });

  it('draws completed placement/collision boundaries without additional session frames or tick registrations', () => {
    const manager = debugDrawForScene(scene) as DevelopmentDebugDraw;
    manager.configure({ enabled: true, disabledCategories: [] }, () => true);
    const frames = vi.spyOn(bridge, 'frame');
    const ticks = vi.spyOn(bridge, 'registerCompletedTickHandler');
    render(frame({}), 0, false);
    frames.mockClear();
    render(frame({}), 0, false);
    expect(frames).toHaveBeenCalledTimes(1);
    expect(ticks).not.toHaveBeenCalled();
    const meshes = manager.renderingScene!.meshes;
    const ring = meshes.find((mesh) => mesh.metadata?.category === 'placement')!;
    const collision = meshes.find((mesh) => mesh.metadata?.category === 'collision')!;
    const center = session.readView().player.position;
    const positions = ring.getVerticesData(VertexBuffer.PositionKind)!;
    expect(positions[0]).toBeCloseTo(center.x * 100 + 200);
    expect(positions[1]).toBeCloseTo(1);
    expect(collision.getVerticesData(VertexBuffer.PositionKind)![0]).toBeCloseTo(
      center.x * 100 + 35,
    );
    expect(ring.scaling.x).toBe(1);
    // Draw the exact simulation shapes around the current authored box and deposit.
    const objectBounds = meshes.filter((mesh) => mesh.name.startsWith('debug:entity:'));
    expect(objectBounds).toHaveLength(definition.blockers.length + definition.deposits.length);
    for (const bounds of objectBounds) {
      const name = bounds.name.slice('debug:'.length, -':collision'.length);
      const object = scene.getMeshByName(name)!;
      object.computeWorldMatrix(true);
      bounds.computeWorldMatrix(true);
      const actual = object.getBoundingInfo().boundingBox;
      const drawn = bounds.getBoundingInfo().boundingBox;
      const deposit = definition.deposits.some(({ id }) => name === `entity:${id}`);
      for (const axis of deposit ? (['x', 'z'] as const) : (['x', 'y', 'z'] as const)) {
        if (deposit) {
          // Only the solid middle of a deposit blocks, inside its ring of small stones.
          expect(drawn.minimumWorld[axis]).toBeGreaterThan(actual.minimumWorld[axis]);
          expect(drawn.maximumWorld[axis]).toBeLessThan(actual.maximumWorld[axis]);
          continue;
        }
        expect(drawn.minimumWorld[axis]).toBeCloseTo(actual.minimumWorld[axis]);
        expect(drawn.maximumWorld[axis]).toBeCloseTo(actual.maximumWorld[axis]);
      }
      expect(bounds.isPickable).toBe(false);
    }
    const dispose = vi.spyOn(ring, 'dispose');
    world.dispose();
    expect(dispose).toHaveBeenCalled();
  });

  it('uses native Babylon phases for controls, one advance, presentation, follow and picking before draw', () => {
    render(frame({}), 0, false); // native start follows the initial awake render
    expect(world.initialized).toBe(true);
    expect(scene.isPhysicsEnabled()).toBeFalsy();
    const order: string[] = [];
    const controls = world.camera.controls.bind(world.camera);
    vi.spyOn(world.camera, 'controls').mockImplementation((...args) => {
      order.push('camera input');
      controls(...args);
    });
    const movement = world.playerController.movement.bind(world.playerController);
    vi.spyOn(world.playerController, 'movement').mockImplementation((...args) => {
      order.push('player input');
      return movement(...args);
    });
    const advance = bridge.frame;
    const driver = vi.spyOn(bridge, 'frame').mockImplementation((...args) => {
      order.push('session');
      return advance(...args);
    });
    const player = world.player.present.bind(world.player);
    vi.spyOn(world.player, 'present').mockImplementation((...args) => {
      order.push('player view');
      player(...args);
    });
    const entities = world.entities.sync.bind(world.entities);
    vi.spyOn(world.entities, 'sync').mockImplementation((...args) => {
      order.push('entities');
      entities(...args);
    });
    const follow = world.camera.follow.bind(world.camera);
    vi.spyOn(world.camera, 'follow').mockImplementation((...args) => {
      order.push('follow');
      follow(...args);
    });
    const pick = world.selection.pick.bind(world.selection);
    vi.spyOn(world.selection, 'pick').mockImplementation((...args) => {
      order.push('pick');
      pick(...args);
    });
    scene.onBeforeDrawPhaseObservable.addOnce(() => order.push('draw'));
    render(frame({ move: { kind: 'vector2', value: { x: 0, y: 1 } } }), 0.25);
    expect(order).toEqual([
      'camera input',
      'player input',
      'session',
      'player view',
      'entities',
      'follow',
      'pick',
      'draw',
    ]);
    expect(driver).toHaveBeenCalledTimes(1);
    expect(session.view.tick).toBe(5);
  });

  it('captures placement once on a zero-tick frame and queues it after advancement', () => {
    render(frame({}), 0, false);
    vi.spyOn(world.selection, 'pick').mockImplementation(() => {
      world.selection.cell = { column: 12, row: 10 };
    });
    const place = vi.spyOn(placement, 'place');
    const pressed = { kind: 'button', held: true, pressed: true, released: false } as const;
    render(frame({ build: pressed, confirm: pressed }), 0.01);
    expect(session.view.tick).toBe(0);
    expect(session.acknowledgements).toEqual([]);
    expect(place).toHaveBeenCalledTimes(1);
    render(frame({}), 0.25);
    expect(session.view.tick).toBe(5);
    expect(session.acknowledgements.length).toBeGreaterThan(0);
    expect(place).toHaveBeenCalledTimes(1);
  });

  it('places and turns both ways from a controller, and keeps the camera still while aiming', () => {
    vi.spyOn(world.selection, 'pick').mockImplementation(() => {
      world.selection.cell = { column: 12, row: 10 };
    });
    const place = vi.spyOn(placement, 'place');
    const pressed = { kind: 'button', held: true, pressed: true, released: false } as const;
    const right = { kind: 'vector2', value: { x: 1, y: 0 } } as const;
    const controller = { cursor: new VirtualCursor(), width: 640, height: 480 };

    const play = (states: Record<string, ActionState>) => {
      world.beginFrame(frame(states), 0.01, true, { x: 0, y: 0 }, () => true, true, controller);
      try {
        scene.render();
      } finally {
        world.endFrame();
      }
    };

    play({ build: pressed });
    play({ rotatePlacementBack: pressed });
    play({ act: pressed });
    expect(place).toHaveBeenLastCalledWith({ column: 12, row: 10 }, 3);
    play({ rotatePlacement: pressed });
    play({ act: pressed });
    expect(place).toHaveBeenLastCalledWith({ column: 12, row: 10 }, 0);

    const { alpha } = camera;
    play({ aim: right, orbit: right });
    expect(camera.alpha).toBe(alpha);
    play({ aim: right, orbit: right, toggleCamera: pressed });
    expect(camera.alpha).not.toBe(alpha);
  });

  it('previews the same pipe corner requested by the placement command', () => {
    const cell = { column: 12, row: 11 };
    const feeder = { column: 12, row: 10 };
    const footprint = { width: 1, depth: 1 };
    vi.spyOn(bridge, 'frame').mockReturnValue(
      view({
        inventory: { pipe: 1 },
        buildings: [
          {
            id: 'feeder',
            buildingId: 'pipe',
            cell: feeder,
            rotation: 0,
            pipeTurn: 'straight',
            footprint,
            position: cellCenter(constructionGrid(definition.grid), feeder),
          },
        ],
      }),
    );
    const pick = world.selection.pick.bind(world.selection);
    vi.spyOn(world.selection, 'pick').mockImplementation((x, y) => {
      pick(x, y);
      world.selection.cell = cell;
    });
    placement.current = () => ({ key: 'pipe', footprint });
    const place = vi.spyOn(placement, 'place').mockImplementation(() => undefined);
    const pressed = { kind: 'button', held: true, pressed: true, released: false } as const;
    render(frame({}), 0);
    render(frame({ build: pressed, rotatePlacement: pressed, confirm: pressed }), 0);
    const preview = scene.getMeshByName('placement-preview')!;
    expect(preview.rotation.y).toBe(0);
    expect(scene.getMeshByName('placement-preview:water-both-back')).toBeTruthy();
    expect(scene.getMeshByName('placement-preview:water-both-right')).toBeTruthy();
    expect(scene.getMeshByName('placement-preview:water-both-front')).toBeNull();
    expect(world.entities.batches.get('feeder')?.pipeTurn).toBe('straight');
    expect(place).toHaveBeenCalledWith(cell, 1);
  });

  it('turns a belt between two facing outputs through four exits, one for each press', () => {
    const cell = { column: 12, row: 11 };
    const footprint = { width: 1, depth: 1 };

    const feeder = (id: string, row: number, rotation: 0 | 2) => ({
      id,
      buildingId: 'conveyor' as const,
      cell: { column: 12, row },
      rotation,
      footprint,
      position: cellCenter(constructionGrid(definition.grid), { column: 12, row }),
    });

    vi.spyOn(bridge, 'frame').mockReturnValue(
      view({
        inventory: { conveyor: 1 },
        buildings: [feeder('below', 10, 0), feeder('above', 12, 2)],
      }),
    );
    const pick = world.selection.pick.bind(world.selection);
    vi.spyOn(world.selection, 'pick').mockImplementation((x, y) => {
      pick(x, y);
      world.selection.cell = cell;
    });
    placement.current = () => ({ key: 'conveyor', footprint });
    const place = vi.spyOn(placement, 'place').mockImplementation(() => undefined);
    const pressed = { kind: 'button', held: true, pressed: true, released: false } as const;
    render(frame({}), 0);
    const shown: number[] = [];
    for (let press = 0; press < 5; press++) {
      render(
        frame({
          confirm: pressed,
          ...(press ? { rotatePlacement: pressed } : { build: pressed }),
        }),
        0,
      );
      const { y } = scene.getMeshByName('placement-preview')!.rotation;
      shown.push(Math.round((y * 2) / Math.PI));
    }
    expect(place.mock.calls.map(([, rotation]) => rotation)).toEqual([0, 1, 2, 3, 0]);
    expect(shown).toEqual([0, 1, 2, 3, 0]);
  });

  it('previews the cable a new pylon joins with only while the bag holds one', () => {
    const grid = constructionGrid(definition.grid);
    const [near, cell] = [4, 14].map((column) => ({ column, row: 11 }));
    const pylon = {
      id: 'near',
      buildingId: 'power-pylon' as const,
      cell: near,
      rotation: 0 as const,
      footprint: { width: 1, depth: 1 },
      position: cellCenter(grid, near),
    };
    const state = { inventory: { 'power-pylon': 1, 'power-connection': 1 } };
    vi.spyOn(bridge, 'frame').mockImplementation(() =>
      view({ inventory: state.inventory, buildings: [pylon] }),
    );
    vi.spyOn(world.selection, 'pick').mockImplementation(() => {
      world.selection.cell = cell;
    });
    placement.current = () => ({ key: 'power-pylon', footprint: pylon.footprint });
    placement.preview = () => ({ valid: true, reason: null, cells: [cell], link: 'near' });
    const shown: unknown[] = [];
    ports.placementFeedback.subscribe((feedback) => shown.push(feedback?.pylon));
    const pressed = { kind: 'button', held: true, pressed: true, released: false } as const;
    render(frame({ build: pressed }), 0);
    const wire = scene.getMeshByName('power-connection-preview') as LinesMesh;
    expect(wire.isEnabled()).toBe(true);
    const points = wire.getVerticesData(VertexBuffer.PositionKind)!;
    const end = cellCenter(grid, cell);
    expect(points[0]).toBeCloseTo(pylon.position.x * 100);
    expect(points[1]).toBeCloseTo((pylon.position.y + PYLON_SPAN_HEIGHT) * 100);
    expect(points.at(-3)).toBeCloseTo(end.x * 100);
    expect(shown.at(-1)).toBe('joins');
    state.inventory = { 'power-pylon': 1, 'power-connection': 0 };
    render(frame({}), 0);
    expect(wire.isEnabled()).toBe(false);
    expect(shown.at(-1)).toBe('needs-cable');
  });

  function connectionFixture() {
    const buildings = [
      {
        id: 'wire-a',
        buildingId: 'wind-turbine' as const,
        cell: { column: 8, row: 9 },
        rotation: 1 as const,
      },
      {
        id: 'wire-b',
        buildingId: 'recycler' as const,
        cell: { column: 8, row: 12 },
        rotation: 0 as const,
      },
    ].map((b) => ({
      ...b,
      position: cellCenter(constructionGrid(definition.grid), b.cell),
      footprint: { width: 1, depth: 1 },
    }));
    const state = {
      completed: view({
        buildings,
        player: {
          position: {
            ...buildings[0].position,
            x: buildings[0].position.x - 1.5,
            z: buildings[0].position.z + 1.5,
          },
          facing: 0,
          moving: false,
          sprinting: false,
        },
      }),
      cursor: buildings[0].cell as GridCell | null,
      slot: 0,
    };
    vi.spyOn(bridge, 'frame').mockImplementation(() => state.completed);
    vi.spyOn(world.selection, 'pick').mockImplementation(() => {
      world.selection.cell = state.cursor;
    });
    placement.current = () => ({
      key: 'power-connection',
      slot: state.slot,
      footprint: { width: 1, depth: 1 },
    });
    placement.preview = (cell, _rotation, anchor) =>
      validatePowerConnection(
        definition,
        state.completed,
        anchor ?? null,
        machineAtCell(state.completed.buildings, cell)?.id ?? '',
      );
    const place = vi.spyOn(placement, 'place').mockImplementation(() => undefined);
    const pressed = { kind: 'button', held: true, pressed: true, released: false } as const;
    return { state, buildings, place, pressed };
  }

  it('previews a wire from the rotated first terminal to the targeted cell and connects only on the second valid click', () => {
    const { state, buildings, place, pressed } = connectionFixture();
    render(frame({ build: pressed, confirm: pressed }), 0);
    expect(place).not.toHaveBeenCalled();
    state.cursor = buildings[1].cell;
    render(frame({}), 0);
    const wire = scene.getMeshByName('power-connection-preview') as LinesMesh;
    expect(wire.isEnabled()).toBe(true);
    expect(wire.isPickable).toBe(false);
    const points = wire.getVerticesData(VertexBuffer.PositionKind)!;
    expect(points[0]).toBeCloseTo(buildings[0].position.x * 100 - 48);
    expect(points[2]).toBeCloseTo(buildings[0].position.z * 100 + 48);
    expect(points.at(-3)).toBeCloseTo(buildings[1].position.x * 100 - 48);
    expect(points.at(-1)).toBeCloseTo(buildings[1].position.z * 100 - 48);
    expect(wire.color.g).toBeCloseTo(0.8);
    state.cursor = { column: 7, row: 7 }; // Empty cells still receive a preview, but cannot complete.
    render(frame({ confirm: pressed }), 0);
    expect(wire.color.r).toBeCloseTo(0.95);
    expect(place).not.toHaveBeenCalled();
    state.cursor = null;
    render(frame({}), 0);
    expect(wire.isEnabled()).toBe(false);
    state.cursor = buildings[1].cell;
    render(frame({ confirm: pressed }), 0);
    expect(place).toHaveBeenCalledExactlyOnceWith(buildings[1].cell, 0, buildings[0].id);
    expect(wire.isEnabled()).toBe(false);
  });

  it('cancels a repeated first cell without placing and clears anchors on UI, B, cancel, slot, generation and removal', () => {
    const { state, buildings, place, pressed } = connectionFixture();
    render(frame({ build: pressed, confirm: pressed }), 0);
    render(frame({ confirm: pressed }), 0); // Same cell cancels the pending connection.
    state.cursor = buildings[1].cell;
    render(frame({ confirm: pressed }), 0);
    expect(place).not.toHaveBeenCalled(); // The third click starts a fresh connection.
    state.cursor = buildings[0].cell;
    render(frame({}), 0);
    expect(scene.getMeshByName('power-connection-preview')!.isEnabled()).toBe(true);
    render(frame({}), 0, false); // UI ownership clears build mode and the first anchor.
    expect(scene.getMeshByName('power-connection-preview')!.isEnabled()).toBe(false);
    render(frame({ build: pressed, confirm: pressed }), 0);
    render(frame({ build: pressed }), 0); // B exits.
    state.cursor = buildings[1].cell;
    render(frame({ build: pressed, confirm: pressed }), 0);
    render(frame({ cancel: pressed }), 0);
    state.cursor = buildings[0].cell;
    render(frame({ build: pressed, confirm: pressed }), 0);
    state.slot = 1; // Even another slot holding the same kind clears the anchor.
    state.cursor = buildings[1].cell;
    render(frame({ confirm: pressed }), 0);
    state.completed = { ...state.completed, worldGeneration: 2 };
    state.cursor = buildings[0].cell;
    render(frame({ confirm: pressed }), 0);
    state.completed = { ...state.completed, buildings: [buildings[1]] };
    state.cursor = buildings[1].cell;
    render(frame({ confirm: pressed }), 0);
    expect(place).not.toHaveBeenCalled();
  });

  it('validates previews only during placement and when relevant completed data changes', () => {
    const completed = session.readView();
    const sample = vi.spyOn(bridge, 'frame').mockReturnValue(completed);
    vi.spyOn(world.selection, 'pick').mockImplementation(() => {
      world.selection.cell = { column: 12, row: 10 };
    });
    const preview = vi.spyOn(placement, 'preview');
    render(frame({}), 0);
    expect(preview).not.toHaveBeenCalled();
    render(frame({ build: { kind: 'button', held: true, pressed: true, released: false } }), 0);
    expect(preview).toHaveBeenCalledTimes(1);
    render(frame({}), 0);
    expect(preview).toHaveBeenCalledTimes(1);
    sample.mockReturnValue({
      ...completed,
      player: {
        ...completed.player,
        position: { ...completed.player.position, x: completed.player.position.x + 0.1 },
      },
    });
    render(frame({}), 0);
    expect(preview).toHaveBeenCalledTimes(2);
    sample.mockReturnValue({ ...completed, deposits: [...completed.deposits] });
    render(frame({}), 0);
    expect(preview).toHaveBeenCalledTimes(3);
  });

  function project(point: Vector3) {
    const screen = Vector3.Project(
      point,
      Matrix.Identity(),
      scene.getTransformMatrix(),
      camera.viewport.toGlobal(engine.getRenderWidth(), engine.getRenderHeight()),
    );
    return {
      x: (screen.x * canvas.clientWidth) / engine.getRenderWidth(),
      y: (screen.y * canvas.clientHeight) / engine.getRenderHeight(),
    };
  }

  it('loads one rig at the centimetre boundary and keeps imported geometry out of selection', () => {
    const root = scene.getTransformNodeByName('player-visual')!;
    expect(root.scaling.asArray()).toEqual([100, 100, 100]);
    expect(scene.skeletons).toHaveLength(1);
    expect(scene.skeletons[0].bones).toHaveLength(65);
    const meshes = scene.meshes.filter((mesh) => mesh.skeleton);
    expect(meshes).toHaveLength(1);
    expect(meshes[0].getTotalIndices() / 3).toBe(104972);
    expect(meshes[0].numBoneInfluencers).toBe(8);
    expect(meshes.every((mesh) => !mesh.isPickable)).toBe(true);
    expect(scene.getMeshByName('Protag-v1.glb')).toBeNull();
    expect(scene.animationGroups.map((clip) => clip.name).sort()).toEqual([
      'Idle',
      'Run',
      'TurnLeft',
      'TurnRight',
      'Walk',
    ]);
    const bounds = root.getHierarchyBoundingVectors(true);
    expect(bounds.max.y - bounds.min.y).toBeGreaterThan(180);
    expect(bounds.max.y - bounds.min.y).toBeLessThan(205);
    expect(Math.abs(bounds.min.y)).toBeLessThan(5);
    expect(scene.getMeshByName('obstacle')!.isEnabled()).toBe(false);
    expect(scene.getMeshByName('player-placeholder')!.isEnabled()).toBe(false);
  });

  it('isolates snapshot geometry, materials, rigs, animations, scripts and simulation across owners', async () => {
    const otherCanvas = document.createElement('canvas');
    const otherEngine = new Engine(otherCanvas, true);
    const otherScene = new Scene(otherEngine);
    let otherWorld: WorldScene | undefined;
    try {
      const otherAssets = await fixture.loadScene(otherScene);
      otherAssets.addAllToScene();
      const otherDefinition = openDefinition();
      const otherSession = new GameSession(otherDefinition, { developerFixture: true });
      otherWorld = await WorldScene.create(
        otherScene,
        otherDefinition,
        { ...testScenePorts(bridge), placement, developerFixture: true },
        fixture.loadCharacter,
      );
      await otherScene.whenReadyAsync();
      const otherCamera = otherScene.activeCamera as ArcRotateCamera;
      const originalAlpha = otherCamera.alpha;
      expect(otherWorld.player).not.toBe(world.player);
      expect(otherWorld.player.root).not.toBe(world.player.root);
      expect(otherDefinition).not.toBe(definition);
      expect(otherDefinition.grid).not.toBe(definition.grid);
      expect(otherDefinition.deposits[0]).not.toBe(definition.deposits[0]);

      const mesh = scene.meshes.find((candidate) => candidate.skeleton)!;
      const otherMesh = otherScene.meshes.find((candidate) => candidate.skeleton)!;
      const vertices = mesh.getVerticesData('position')!;
      const otherVertices = otherMesh.getVerticesData('position')!;
      const originalVertex = otherVertices[0];
      expect(otherMesh).not.toBe(mesh);
      expect(otherMesh.getScene()).toBe(otherScene);
      expect(otherVertices).not.toBe(vertices);
      expect(otherMesh.material).not.toBe(mesh.material);
      expect(otherScene.skeletons[0]).not.toBe(scene.skeletons[0]);
      expect(otherScene.skeletons[0].bones[0]).not.toBe(scene.skeletons[0].bones[0]);
      const originalBonePosition = otherScene.skeletons[0].bones[0].getPosition();
      const originalAlphaValue = otherMesh.material!.alpha;

      const animation = scene.animationGroups.find((clip) => clip.name === 'Walk')!;
      const otherAnimation = otherScene.animationGroups.find((clip) => clip.name === 'Walk')!;
      const key = animation.targetedAnimations[0].animation.getKeys()[0];
      const otherKey = otherAnimation.targetedAnimations[0].animation.getKeys()[0];
      const originalFrame = otherKey.frame;
      expect(otherAnimation).not.toBe(animation);
      expect(otherAnimation.targetedAnimations[0].target).not.toBe(
        animation.targetedAnimations[0].target,
      );
      expect(otherKey).not.toBe(key);

      vertices[0] += 100;
      mesh.material!.alpha = 0.25;
      scene.skeletons[0].bones[0].setPosition(new Vector3(100, 200, 300));
      key.frame += 10;
      animation.speedRatio = 7;
      camera.alpha += 1;
      world.player.root.position.x = 9999;
      session.advance(0.25);
      expect(session.view.tick).toBeGreaterThan(0);
      expect(otherSession.view.tick).toBe(0);
      expect(otherVertices[0]).toBe(originalVertex);
      expect(otherMesh.material!.alpha).toBe(originalAlphaValue);
      expect(otherScene.skeletons[0].bones[0].getPosition()).toEqual(originalBonePosition);
      expect(otherKey.frame).toBe(originalFrame);
      expect(otherAnimation.speedRatio).not.toBe(7);
      expect(otherCamera.alpha).toBe(originalAlpha);
      expect(otherWorld.player.root.position.x).not.toBe(9999);

      // Destruction must not invalidate another owner's assets or render hooks.
      world.dispose();
      assets.dispose();
      scene.dispose();
      otherWorld.player.present(otherSession.view, 0.05, true);
      expect(() => otherScene.render()).not.toThrow();
      expect(otherMesh.isDisposed()).toBe(false);
      expect(otherScene.skeletons).toHaveLength(1);
      expect(otherAnimation.animatables[0].weight).toBeGreaterThanOrEqual(0);
      expect(openDefinition()).toEqual(otherDefinition);
    } finally {
      otherWorld?.dispose();
      otherEngine.dispose();
    }
  });

  it('interpolates published metre positions and blends movement clips without moving the root itself', () => {
    const root = scene.getTransformNodeByName('player-visual')!;
    const initial = view();
    present(initial, 0.05, true);
    expect(root.position.asArray()).toEqual([100, 0, 100]);
    const walking = view({
      tick: 1,
      player: {
        position: { x: 3, y: 0, z: 1 },
        facing: Math.PI / 2,
        moving: true,
        sprinting: false,
      },
    });
    present(walking, 0.0125, true);
    expect(root.position.x).toBeCloseTo(150);
    present(walking, 0.0125, true);
    expect(root.position.x).toBeCloseTo(200);
    present(walking, 0.1, true);
    expect(root.position.asArray()).toEqual([300, 0, 100]);
    expect(root.rotation.y).toBeGreaterThan(0);
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2);
    for (let step = 0; step < 12; step++) present(walking, 0.05, true);
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2);
    const walk = scene.animationGroups.find((clip) => clip.name === 'Walk')!;
    const idle = scene.animationGroups.find((clip) => clip.name === 'Idle')!;
    expect(walk.animatables[0].weight).toBeCloseTo(1);
    expect(idle.animatables[0].weight).toBeCloseTo(0);
    expect(walk.speedRatio).toBeCloseTo(1.5 / 1.7707664);
    const position = root.position.clone();
    walk.goToFrame(walk.to);
    scene.render();
    expect(root.position.asArray()).toEqual(position.asArray());

    const running = view({ tick: 2, player: { ...walking.player, sprinting: true } });
    present(running, 0.4, true);
    const run = scene.animationGroups.find((clip) => clip.name === 'Run')!;
    expect(run.animatables[0].weight).toBeCloseTo(1);
    expect(run.speedRatio).toBeCloseTo(3 / 3.9823594);
    present(running, 0.05, false);
    expect(scene.animationGroups.every((clip) => !clip.isPlaying)).toBe(true);
    present(running, 0.05, true);
    expect(run.isPlaying).toBe(true);
    expect(root.position.asArray()).toEqual(position.asArray());
  });

  it('maps movement through the current camera yaw and clamps orbit and zoom', () => {
    camera.setTarget(Vector3.Zero());
    camera.alpha = -Math.PI / 2;
    camera.beta = Math.PI / 3;
    scene.render();
    const move = frame({ move: { kind: 'vector2', value: { x: 0, y: 1 } } });
    expect(world.playerController.movement(move).x).toBeCloseTo(0);
    expect(world.playerController.movement(move).z).toBeCloseTo(1);
    camera.alpha = 0;
    scene.render();
    expect(world.playerController.movement(move).x).toBeCloseTo(-1);
    expect(world.playerController.movement(move).z).toBeCloseTo(0);
    world.camera.controls(
      frame({
        orbit: { kind: 'vector2', value: { x: 1, y: 1 } },
        zoomIn: { kind: 'button', held: true, pressed: true, released: false },
      }),
      100,
    );
    expect(camera.radius).toBe(600);
    expect(camera.beta).toBeCloseTo(Math.PI / 9);
    world.camera.controls(
      frame({
        orbit: { kind: 'vector2', value: { x: -1, y: -1 } },
        zoomOut: { kind: 'button', held: true, pressed: true, released: false },
      }),
      100,
    );
    expect(camera.radius).toBe(2400);
    expect(camera.beta).toBeCloseTo((Math.PI * 5) / 12);
    expect(camera.inputs.attached['keyboard']).toBeUndefined();
    expect(camera.movement.input.resolveInteraction('pointer', { button: 2 })?.interaction).toBe(
      'rotate',
    );
    expect(camera.movement.input.resolveInteraction('pointer', { button: 0 })).toBeNull();
    expect(camera.movement.input.resolveInteraction('wheel')?.interaction).toBe('zoom');
  });

  it('frames the player on the zero-second frame drawn before the world is revealed', () => {
    // Stand well away from the authored camera target, as a loaded save does.
    const started = view({
      worldGeneration: 7,
      player: { ...view().player, position: { x: 5, y: 1, z: -4 } },
    });
    vi.spyOn(bridge, 'frame').mockReturnValue(started);
    const { alpha, beta, radius } = camera;

    const expectFramed = () => {
      const target = camera.getTarget();
      expect(target.x).toBeCloseTo(500);
      expect(target.y).toBeCloseTo(185);
      expect(target.z).toBeCloseTo(-400);
    };

    render({ context: null, revision: 0, states: {} }, 0, false);
    expectFramed();
    expect(camera.alpha).toBeCloseTo(alpha);
    expect(camera.beta).toBeCloseTo(beta);
    expect(camera.radius).toBeCloseTo(radius);

    render({ context: null, revision: 0, states: {} }, 0.05, false);
    expectFramed();
  });

  it('follows translated player positions without changing the selected orbit or zoom', () => {
    camera.alpha = 0.63;
    camera.beta = 1.15;
    camera.radius = 900;
    present(view(), 0.05, false);
    scene.render();
    const target = camera.getTarget().clone();
    const offset = camera.position.subtract(target);
    const moved = view({
      tick: 1,
      player: { ...view().player, position: { x: 5, y: 0, z: -4 } },
    });
    for (let step = 0; step < 20; step++) {
      present(moved, 0.05, false);
      scene.render();
      expect(camera.alpha).toBeCloseTo(0.63);
      expect(camera.beta).toBeCloseTo(1.15);
      expect(camera.radius).toBeCloseTo(900);
    }
    expect(camera.getTarget().x).toBeGreaterThan(target.x + 300);
    expect(camera.getTarget().z).toBeLessThan(target.z - 300);
    const followedOffset = camera.position.subtract(camera.getTarget());
    expect(followedOffset.x).toBeCloseTo(offset.x);
    expect(followedOffset.y).toBeCloseTo(offset.y);
    expect(followedOffset.z).toBeCloseTo(offset.z);
  });

  it('turns the visible character toward the published +Z and +X headings after glTF conversion', () => {
    const toe = scene.getTransformNodeByName('mixamorig:LeftToeBase')!;
    const foot = scene.getTransformNodeByName('mixamorig:LeftFoot')!;
    expect(toe).not.toBeNull();
    expect(foot).not.toBeNull();
    present(view(), 0.05, false);
    scene.render();
    let forward = toe.getAbsolutePosition().subtract(foot.getAbsolutePosition());
    forward.y = 0;
    forward.normalize();
    expect(forward.z).toBeGreaterThan(0.6);
    for (let step = 0; step < 32; step++)
      present(view({ player: { ...view().player, facing: Math.PI / 2 } }), 0.05, true);
    scene.render();
    forward = toe.getAbsolutePosition().subtract(foot.getAbsolutePosition());
    forward.y = 0;
    forward.normalize();
    expect(forward.x).toBeGreaterThan(0.6);
  });

  it.each([-1, 1])(
    'keeps idle active while smoothly rotating in direction %s without turn animation or movement',
    (direction) => {
      const root = scene.getTransformNodeByName('player-visual')!;
      present(view(), 0.05, true);
      const turning = view({ player: { ...view().player, facing: (direction * Math.PI) / 2 } });
      const before = JSON.stringify(turning);
      present(turning, 0.025, true);
      expect(direction * root.rotation.y).toBeGreaterThan(0);
      expect(direction * root.rotation.y).toBeLessThan(Math.PI / 2);
      const turns = scene.animationGroups.filter((clip) => clip.name.startsWith('Turn'));
      const idle = scene.animationGroups.find((clip) => clip.name === 'Idle')!;
      expect(turns).toHaveLength(2);
      expect(turns.every((clip) => !clip.isStarted && !clip.isPlaying)).toBe(true);
      expect(idle.animatables[0].weight).toBe(1);
      expect(root.position.asArray()).toEqual([100, 0, 100]);
      const pausedHeading = root.rotation.y;
      const pausedWeight = idle.animatables[0].weight;
      present(turning, 0.2, false);
      expect(root.rotation.y).toBe(pausedHeading);
      expect(idle.animatables[0].weight).toBe(pausedWeight);
      expect(idle.isPlaying).toBe(false);
      for (let step = 0; step < 2; step++) present(turning, 0.05, true);
      expect(root.rotation.y).toBeCloseTo((direction * Math.PI) / 2);
      expect(
        scene.animationGroups.find((clip) => clip.name === 'Idle')!.animatables[0].weight,
      ).toBeGreaterThan(0.99);
      expect(root.position.asArray()).toEqual([100, 0, 100]);
      expect(JSON.stringify(turning)).toBe(before);
      expect(turns.every((clip) => !clip.isStarted && !clip.isPlaying)).toBe(true);
    },
  );

  it.each([false, true])(
    'keeps locomotion active throughout a smooth reversal, sprinting=%s',
    (sprinting) => {
      const root = scene.getTransformNodeByName('player-visual')!;
      present(view(), 0.05, true);
      const reversing = view({
        tick: 1,
        player: { position: { x: 1, y: 0, z: -1 }, facing: Math.PI, moving: true, sprinting },
      });
      present(reversing, 0.05, true);
      expect(root.position.asArray()).toEqual([100, 0, -100]);
      expect(root.rotation.y).toBeGreaterThan(0);
      expect(root.rotation.y).toBeCloseTo(Math.PI / 4);
      const turns = scene.animationGroups.filter((clip) => clip.name.startsWith('Turn'));
      const locomotion = scene.animationGroups.find(
        (clip) => clip.name === (sprinting ? 'Run' : 'Walk'),
      )!;
      expect(locomotion.animatables[0].weight).toBeGreaterThan(0.5);
      for (let step = 0; step < 3; step++) {
        present(reversing, 0.05, true);
        expect(turns.every((clip) => !clip.isStarted && !clip.isPlaying)).toBe(true);
      }
      expect(root.rotation.y).toBeCloseTo(Math.PI);
      expect(locomotion.animatables[0].weight).toBeGreaterThan(0.95);
      expect(root.position.asArray()).toEqual([100, 0, -100]);
    },
  );

  it.each([30, 60, 144])(
    'turns at the same bounded rate at %s presentation frames per second',
    (fps) => {
      const root = scene.getTransformNodeByName('player-visual')!;
      present(view(), 0, true);
      const turning = view({ player: { ...view().player, facing: Math.PI, moving: true } });
      let previous = 0;
      for (let step = 0; step < fps / 10; step++) {
        present(turning, 1 / fps, true);
        expect(root.rotation.y - previous).toBeLessThanOrEqual((Math.PI * 5) / fps + 1e-8);
        previous = root.rotation.y;
      }
      const frames = Math.ceil(fps / 10);
      expect(root.rotation.y).toBeCloseTo((Math.PI * 5 * frames) / fps, 6);
      present(turning, 0.1, true);
      expect(root.rotation.y).toBeCloseTo(Math.PI, 6);
    },
  );

  it('finishes a brief movement tap at the same rate after movement stops', () => {
    const root = scene.getTransformNodeByName('player-visual')!;
    present(view(), 0, true);
    const tapped = view({ tick: 1, player: { ...view().player, facing: Math.PI, moving: true } });
    present(tapped, 0.05, true);
    expect(root.rotation.y).toBeCloseTo(Math.PI / 4);
    const stopped = { ...tapped, tick: 2, player: { ...tapped.player, moving: false } };
    present(stopped, 0.05, true);
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2);
    present(stopped, 0.1, true);
    expect(root.rotation.y).toBeCloseTo(Math.PI);
    expect(root.position.asArray()).toEqual([100, 0, 100]);
  });

  it('takes the short turn across the -pi/pi boundary', () => {
    const root = scene.getTransformNodeByName('player-visual')!;
    present(view({ player: { ...view().player, facing: Math.PI - 0.1 } }), 0, true);
    const turning = view({ player: { ...view().player, facing: -Math.PI + 0.1 } });
    present(turning, 0.005, true);
    expect(root.rotation.y).toBeGreaterThan(Math.PI - 0.1);
    expect(root.rotation.y).toBeLessThan(Math.PI);
    present(turning, 0.15, true);
    expect(root.rotation.y).toBeCloseTo(-Math.PI + 0.1);
  });

  it.each([
    { hardwareScaling: 1, alpha: -Math.PI / 2 },
    { hardwareScaling: 0.5, alpha: 0 },
    { hardwareScaling: 2, alpha: Math.PI / 3 },
  ])(
    'picks the same cell at a CSS offset, scaling $hardwareScaling and rotated camera $alpha',
    ({ hardwareScaling, alpha }) => {
      engine.setHardwareScalingLevel(hardwareScaling);
      engine.resize();
      camera.alpha = alpha;
      camera.beta = Math.PI / 3;
      camera.radius = 1500;
      camera.setTarget(Vector3.Zero());
      scene.render();
      expect(canvas.getBoundingClientRect().left).toBe(73);
      expect(canvas.getBoundingClientRect().top).toBe(47);
      const screen = project(new Vector3(350, 0, 350));
      world.selection.pick(screen.x, screen.y);
      expect(world.selection.cell).toEqual({ column: 13, row: 13 });
      expect(scene.getMeshByName('cell-selection')!.position.asArray()).toEqual([350, 1, 350]);

      const blocker = scene.getMeshByName('entity:blocker')!;
      const entityScreen = project(blocker.position);
      const ghost = blocker.clone('test-placement-ghost', null)!;
      ghost.position.copyFrom(Vector3.Lerp(blocker.position, camera.position, 0.2));
      ghost.metadata = { worldEntity: 'placement-preview' };
      ghost.isPickable = false;
      ghost.computeWorldMatrix(true);
      world.selection.pick(entityScreen.x, entityScreen.y);
      expect(world.selection.entity).toBe('blocker');
      ghost.isPickable = true;
      ghost.setEnabled(false);
      world.selection.pick(entityScreen.x, entityScreen.y);
      expect(world.selection.entity).toBe('blocker');
      ghost.dispose();
      world.selection.pick(-100000, -100000);
      expect(world.selection.cell).toBeNull();
      expect(world.selection.entity).toBeNull();
      expect(scene.getMeshByName('cell-selection')!.isEnabled()).toBe(false);
    },
  );

  it('rotates placement feedback around the selected anchor and renders accepted footprints once', () => {
    world.selection.cell = { column: 13, row: 13 };
    world.placement.showPreview(true, 0, true);
    const preview = scene.getMeshByName('placement-preview')!;
    expect(preview.position.asArray()).toEqual([350, 0, 350]);
    expect(preview.isEnabled()).toBe(true);
    expect(
      [preview, ...preview.getChildMeshes()].every(
        (mesh) => !mesh.isPickable && !mesh.metadata?.worldEntity,
      ),
    ).toBe(true);
    const material = preview.material as StandardMaterial;
    expect(material.diffuseColor.g).toBeGreaterThan(material.diffuseColor.r);
    world.placement.showPreview(true, 1, false);
    expect(preview.position.asArray()).toEqual([350, 0, 350]);
    expect(preview.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(material.diffuseColor.r).toBeGreaterThan(material.diffuseColor.g);
    const placed = view({
      buildings: [
        {
          id: 'placed-1',
          buildingId: 'test-building',
          cell: world.selection.cell,
          position: { x: 3.5, y: 0, z: 3.5 },
          footprint: { width: 4, depth: 2 },
          rotation: 1,
        },
      ],
    });
    present(placed, 0.05, false);
    present(placed, 0.05, false);
    const buildings = scene.meshes.filter((mesh) => mesh.name === 'entity:placed-1');
    expect(buildings).toHaveLength(1);
    expect(buildings[0].position.asArray()).toEqual([350, 0, 350]);
    expect(buildings[0].rotation.y).toBeCloseTo(Math.PI / 2);
    world.selection.cell = null;
    world.placement.showPreview(true, 1, true);
    expect(preview.isEnabled()).toBe(false);
  });

  it('disposes character animation, dynamic meshes and feedback materials with its owner', () => {
    const character = scene.meshes.filter((mesh) => mesh.skeleton);
    const clips = [...scene.animationGroups];
    const ground = scene.getMeshByName('ground')!;
    world.dispose();
    expect(character.every((mesh) => mesh.isDisposed())).toBe(true);
    expect(clips.every((clip) => !scene.animationGroups.includes(clip))).toBe(true);
    expect(scene.getMeshByName('placement-preview')).toBeNull();
    expect(scene.getMeshByName('cell-selection')).toBeNull();
    expect(scene.meshes.some((mesh) => mesh.name.startsWith('entity:'))).toBe(false);
    expect(
      scene.materials.some((material) =>
        ['placement-feedback', 'selection'].includes(material.name),
      ),
    ).toBe(false);
    expect(ground.isDisposed()).toBe(false);
  });

  it('cleans up partially constructed scripts if an authored camera binding is invalid', async () => {
    world.dispose();
    // Babylon defers removal of observers until the current task has finished.
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    scene.activeCamera = null;
    const beforeUpdates = scene.onBeforeRenderObservable.observers.length;
    // Keep a cold glTF construction-failure check alongside the snapshot behavior cases.
    await expect(WorldScene.create(scene, definition, testScenePorts(bridge))).rejects.toThrow(
      'authored ArcRotateCamera',
    );
    expect(scene.getTransformNodeByName('world-scripts')).toBeNull();
    expect(scene.getTransformNodeByName('player-visual')).toBeNull();
    expect(scene.meshes.some((mesh) => mesh.name.startsWith('entity:'))).toBe(false);
    expect(scene.skeletons).toHaveLength(0);
    expect(scene.animationGroups).toHaveLength(0);
    expect(scene.onBeforeRenderObservable.observers).toHaveLength(beforeUpdates);
  });

  it('fades an obstructing world entity and restores it once the view is clear', () => {
    present(view(), 0.05, false);
    scene.render();
    const blocker = scene.getMeshByName('entity:blocker')!;
    const target = new Vector3(100, 85, 100);
    blocker.position.copyFrom(Vector3.Lerp(camera.position, target, 0.5));
    blocker.computeWorldMatrix(true);
    world.camera.follow(0);
    expect(blocker.visibility).toBe(0.25);
    blocker.position.x += 2000;
    blocker.computeWorldMatrix(true);
    world.camera.follow(0);
    expect(blocker.visibility).toBe(1);
    expect(scene.getMeshByName('ground')!.visibility).toBe(1);
  });

  describe('on the shipped landscape', () => {
    let route: { x: number; z: number };
    let patch: ChunkCoordinate;

    /** Trees far enough inside one patch that its neighbours cannot matter. */
    function sitesIn({ column, row }: ChunkCoordinate) {
      const { origin } = definition.grid;
      const left = origin.x + column * WORLD_CHUNK_METRES;
      const bottom = origin.z + row * WORLD_CHUNK_METRES;
      const right = left + WORLD_CHUNK_METRES;
      const top = bottom + WORLD_CHUNK_METRES;
      return treeSites(definition, left, bottom).filter(
        ({ x, z }) => Math.min(x - left, z - bottom, right - x, top - z) > 6,
      );
    }

    /** The closest patch to spawn with one tree to clear for a route and others to keep. */
    function woodedPatch(): ChunkCoordinate {
      const { origin, columns, rows, metresPerCell } = definition.grid;
      const spawn = chunkAt(definition.spawn.x, definition.spawn.z, origin);
      const patches: ChunkCoordinate[] = [];
      for (let row = 0; row * WORLD_CHUNK_METRES < rows * metresPerCell; row++)
        for (let column = 0; column * WORLD_CHUNK_METRES < columns * metresPerCell; column++)
          patches.push({ column, row });

      const distance = ({ column, row }: ChunkCoordinate) =>
        Math.hypot(column - spawn.column, row - spawn.row);

      return patches
        .sort((a, b) => distance(a) - distance(b))
        .find((candidate) => sitesIn(candidate).length > 2)!;
    }

    beforeAll(() => {
      openDefinition = () => fixture.definition();
      prepareScene = () => {
        // Author one short route through a known tree.
        patch = woodedPatch();
        route = sitesIn(patch)[0];
        const corridor = [
          { x: route.x - 1, z: route.z },
          { x: route.x + 1, z: route.z },
        ];
        definition = { ...definition, trees: { corridors: [corridor] } };
      };
    });

    afterAll(() => {
      openDefinition = flatWorld;
      prepareScene = addFlatWorldMeshes;
    });

    it('keeps the entire authored landscape within the far plane and loads its distant ground and water', () => {
      const { columns, rows, metresPerCell } = definition.grid;
      expect(camera.maxZ).toBeGreaterThan(100 * Math.hypot(columns, rows) * metresPerCell);
      const across = Math.ceil((columns * metresPerCell) / WORLD_CHUNK_METRES);
      const down = Math.ceil((rows * metresPerCell) / WORLD_CHUNK_METRES);

      const ground = () =>
        scene.meshes.filter((mesh) => mesh.name.startsWith('environment-cells:'));

      // Let the two-patch-per-frame terrain queue fill without walking away from spawn.
      for (let index = 0; index < (across * down) / 2; index++) render(frame({}), 0, false);
      expect(ground()).toHaveLength(across * down);
      const far = `${across - 1},${down - 1}`;
      expect(scene.getMeshByName(`environment-cells:${far}`)).not.toBeNull();
      expect(scene.meshes.some((mesh) => mesh.name.startsWith('environment-water:'))).toBe(true);
      expect(scene.meshes.some((mesh) => mesh.name.startsWith(`landscape-scatter:${far}:`))).toBe(
        false,
      );
    }, 60000);

    it('keeps authored routes clear and updates mature trees during walking, construction and Free Cam', async () => {
      expect(definition.trees!.corridors).toHaveLength(1);
      const sites = sitesIn(patch);
      expect(sites.some((t) => t.x === route.x && t.z === route.z)).toBe(false);
      const site = sites[0];
      expect(site).toBeDefined();
      const { chunk, slot } = environmentAddress(environmentCell(definition, site.x, site.z));
      const prepared = editableView(session.view);
      prepared.factory!.environment!.landscapeHealth!.chunks = { [chunk]: { [slot]: 100 } };
      prepared.player.position = { x: site.x - 1.7, y: site.y, z: site.z };
      prepared.player.moving = true;
      prepared.tick++;
      vi.spyOn(bridge, 'frame').mockReturnValue(prepared);
      const updates = vi.spyOn(LandscapeTrees.prototype, 'update');
      camera.alpha = 0;
      camera.beta = 1.27;
      camera.radius = 900;

      const advance = () => {
        for (let i = 0; i < 8; i++) render(frame({}), 0.1);
      };

      advance();
      await scene.whenReadyAsync();
      const tree = updates.mock.calls
        .flatMap((call) => call[1])
        .find((t) => t.x === site.x && t.z === site.z)!;
      const drawn = updates.mock.calls.flatMap((call) => call[1]);
      expect(drawn.some((t) => t.x === route.x && t.z === route.z)).toBe(false);
      const mesh = scene.getMeshByName('landscape-trees') as Mesh;
      expect(mesh.isEnabled()).toBe(true);
      expect(tree.opacity).toBeCloseTo(0.25);
      const count = mesh.thinInstanceCount;
      const free = new FreeCam(camera, canvas);
      try {
        scene.activeCamera = free.camera;
        render(frame({}), 0.05, false, true);
        expect(tree.opacity).toBe(1);
        free.camera.position.x += 18000;
        render(frame({}), 0.05, false, true);
        expect(mesh.isEnabled()).toBe(false);
      } finally {
        scene.activeCamera = camera;
        free.dispose();
      }
      camera.alpha = Math.PI;
      prepared.tick++;
      prepared.player.position.x -= 0.25;
      advance();
      expect(mesh.thinInstanceCount).toBe(count);
      expect(
        updates.mock.calls
          .flatMap((call) => call[1])
          .reverse()
          .find((t) => t.x === site.x && t.z === site.z)?.opacity,
      ).toBe(1);
      const grid = constructionGrid(definition.grid);
      const cell = {
        column: Math.floor(site.x - grid.origin.x),
        row: Math.floor(site.z - grid.origin.z),
      };
      prepared.buildings = [makeBuilding(definition, 'pipe-test', 'pipe', cell, 0)];
      updates.mockClear();
      render(frame({}), 0.05);
      expect(mesh.thinInstanceCount).toBeLessThan(count);
      expect(updates.mock.calls.length).toBeLessThan(9);
      updates.mockClear();
      prepared.buildings = [...prepared.buildings];
      render(frame({}), 0.05);
      expect(updates).not.toHaveBeenCalled();
      prepared.buildings = [];
      render(frame({}), 0.05);
      expect(mesh.thinInstanceCount).toBe(count);
    }, 30000);
  });
});
