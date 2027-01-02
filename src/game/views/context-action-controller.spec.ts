import { NullEngine } from '@babylonjs/core/Engines/nullEngine';
import { Scene } from '@babylonjs/core/scene';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import { BehaviorSubject } from 'rxjs';
import type { ControllerAim } from '@contracts/game-client';
import type { ActionState } from '@contracts/input';
import type { WorldView } from '@contracts/world';
import { worldFixture } from '../../../tests/support/world-fixture';
import { testScenePorts } from '../../testing/game-ports';
import { VirtualCursor } from '../input/virtual-cursor';
import { ContextActionController, worldAction as resolveAction } from './context-action-controller';
import { CursorController } from './cursor-controller';
import type { SelectionController } from './selection-controller';
import { WorldFrame } from './world-frame';

class ActionProbe extends ContextActionController {
  public late(): void {
    super.onLateUpdate();
  }
}

class CursorProbe extends CursorController {
  public update(): void {
    super.onUpdate();
  }
}

const pressed: ActionState = { kind: 'button', held: true, pressed: true, released: false };

const stick = (x: number, y: number): ActionState => ({ kind: 'vector2', value: { x, y } });

const deposit = (id: string, x: number, extra: object = {}) => ({
  id,
  kind: 'scrap',
  position: { x, y: 0, z: 0 },
  quantity: 5,
  footprint: { width: 1, depth: 1 },
  rotation: 0,
  ...extra,
});

const { grid } = worldFixture();

const worldAction = (world: WorldView, pointed: string | null) =>
  resolveAction(world, pointed, grid);

const pile = (id: string, x: number) => ({ id, position: { x, y: 0, z: 0 } });

const buggy = (x: number, driven = false) => ({
  id: 'vehicle-1',
  model: 'scrap-buggy',
  position: { x, y: 0.8, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  steer: 0,
  speed: 0,
  driven,
});

function view(entities: object = {}): WorldView {
  return {
    player: { position: { x: 0, y: 0, z: 0 }, facing: 0, moving: false, sprinting: false },
    deposits: [],
    buildings: [],
    ...entities,
  } as unknown as WorldView;
}

describe('worldAction', () => {
  it('uses what the cursor points at before anything nearby', () => {
    const world = view({
      deposits: [deposit('near', 1), deposit('far', 30)],
      buildings: [
        { id: 'machine', buildingId: 'recycler' },
        { id: 'marker', buildingId: 'test-building' },
      ],
      ground: [pile('pile', 1)],
      vehicles: [buggy(20)],
    });
    expect(worldAction(world, 'machine')).toEqual({ verb: 'inspect', target: 'machine' });
    expect(worldAction(world, 'pile')).toEqual({ verb: 'pickup', target: 'pile' });
    expect(worldAction(world, 'vehicle-1')).toEqual({ verb: 'cargo', target: 'vehicle-1' });
    expect(worldAction(world, 'far')).toEqual({ verb: 'salvage', target: 'far' });
    expect(worldAction(world, 'marker')).toEqual({ verb: 'salvage', target: 'near' });
  });

  it('salvages, then picks up, whatever is closest within reach when nothing is aimed at', () => {
    expect(
      worldAction(
        view({ deposits: [deposit('b', 1.5), deposit('a', 1)], ground: [pile('p', 0)] }),
        null,
      ),
    ).toEqual({ verb: 'salvage', target: 'a' });
    const spent = [deposit('empty', 1, { quantity: 0 }), deposit('shut', 1, { sealed: true })];
    expect(worldAction(view({ deposits: spent, ground: [pile('p', 2)] }), null)).toEqual({
      verb: 'pickup',
      target: 'p',
    });
    expect(worldAction(view({ deposits: [deposit('far', 2.6)] }), null)).toBeNull();
  });

  it('measures reach to where a deposit stands, not to the corner of its footprint', () => {
    const wide = { footprint: { width: 2, depth: 2 } };

    const standing = (x: number, z: number) =>
      worldAction(
        view({ deposits: [deposit('wide', 0, { ...wide, position: { x, y: 0, z } })] }),
        null,
      );

    // The middle is a metre further along both axes than the position.
    expect(standing(-2.5, -2.5)).toEqual({ verb: 'salvage', target: 'wide' });
    expect(standing(1, 1)).toBeNull();
  });

  it('opens the cargo of a vehicle being driven, whatever is under the cursor', () => {
    const world = view({ deposits: [deposit('near', 1)], vehicles: [buggy(0, true)] });
    expect(worldAction(world, 'near')).toEqual({ verb: 'cargo', target: 'vehicle-1' });
  });
});

describe('controller cursor and contextual button', () => {
  let engine: NullEngine;
  let frame: WorldFrame;
  let started: string[];
  let aim: BehaviorSubject<ControllerAim | null>;
  let selection: { entity: string | null };
  let tick: (states?: Record<string, ActionState>) => void;

  beforeEach(() => {
    engine = new NullEngine();
    const scene = new Scene(engine);
    started = [];
    aim = new BehaviorSubject<ControllerAim | null>(null);
    frame = new WorldFrame({
      ...testScenePorts(),
      salvage: { start: (target) => started.push(target) },
      controllerAim: aim,
    });
    frame.isCurrent = () => true;
    frame.active = true;
    frame.seconds = 0.1;
    frame.controller = { cursor: new VirtualCursor(), width: 1000, height: 500 };
    selection = { entity: null };
    const cursor = new CursorProbe(new TransformNode('cursor', scene), frame);
    const action = new ActionProbe(
      new TransformNode('action', scene),
      { grid },
      selection as SelectionController,
      frame,
    );
    tick = (states = {}) => {
      frame.input = { context: 'gameplay', revision: 0, states };
      cursor.update();
      action.late();
    };
  });

  afterEach(() => engine.dispose());

  it('moves the pointer with the right stick until the toggle hands it to the camera', () => {
    frame.view = view();
    tick({ aim: stick(1, 0) });
    expect(frame.aiming).toBe(true);
    expect(frame.pointer.x).toBeGreaterThan(500);
    expect(frame.pointer.y).toBe(250);
    const { x } = frame.pointer;
    tick({ aim: stick(1, 0), toggleCamera: pressed });
    expect(frame.aiming).toBe(false);
    expect(frame.pointer.x).toBe(x);
    expect(aim.value?.stick).toBe('camera');
    tick({ aim: stick(0, 1), toggleCamera: pressed });
    expect(frame.pointer.y).toBeLessThan(250);
    expect(aim.value?.stick).toBe('cursor');
  });

  it('leaves the stick to the camera while driving', () => {
    frame.view = view({ vehicles: [buggy(0, true)] });
    tick({ aim: stick(1, 0) });
    expect(frame.aiming).toBe(false);
    expect(frame.pointer).toEqual({ x: 500, y: 250 });
    expect(aim.value).toMatchObject({
      stick: 'driving',
      prompts: [
        { action: 'act', verb: 'cargo' },
        { action: 'drive', verb: 'leave' },
      ],
    });
  });

  it('starts salvage and selects other targets, and says when a deposit is out of reach', () => {
    frame.view = view({
      deposits: [deposit('near', 1), deposit('far', 9), deposit('shut', 1, { sealed: true })],
      buildings: [{ id: 'machine', buildingId: 'recycler' }],
    });
    tick();
    expect(aim.value?.prompts).toEqual([{ action: 'act', verb: 'salvage' }]);
    expect(started).toEqual([]);
    tick({ act: pressed });
    expect(started).toEqual(['near']);
    selection.entity = 'far';
    tick();
    expect(aim.value?.prompts).toEqual([{ action: 'act', verb: 'approach' }]);
    selection.entity = 'shut';
    tick();
    expect(aim.value?.prompts).toEqual([{ action: 'act', verb: 'sealed' }]);
    selection.entity = 'machine';
    tick({ act: pressed });
    expect(started).toEqual(['near']);
    expect((frame.options.selection as BehaviorSubject<unknown>).value).toEqual({
      kind: 'entity',
      id: 'machine',
    });
  });

  it('hands the button to build mode, and hides the cursor in menus or for the mouse', () => {
    frame.view = view({ deposits: [deposit('near', 1)], vehicles: [buggy(2)] });
    frame.placing = true;
    frame.modePrompt = { action: 'act', verb: 'place' };
    tick({ act: pressed });
    expect(started).toEqual([]);
    expect(aim.value?.prompts).toEqual([{ action: 'act', verb: 'place' }]);
    frame.controller = null;
    tick();
    expect(aim.value).toBeNull();
    frame.controller = { cursor: new VirtualCursor(), width: 1000, height: 500 };
    frame.active = false;
    tick();
    expect(aim.value).toBeNull();
  });
});
