import { Color3 } from '@babylonjs/core/Maths/math.color';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Material } from '@babylonjs/core/Materials/material';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { MeshBuilder } from '@babylonjs/core/Meshes/meshBuilder';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import type { Scene } from '@babylonjs/core/scene';
import { VEHICLE_SETTINGS } from '@content/vehicles';

const buggy = VEHICLE_SETTINGS['scrap-buggy'];

/** Centimetres from the chassis centre down to the ground when the buggy rests on its wheels. */
export const BUGGY_REST_HEIGHT = 78;

/** Centimetres across a tyre. */
const WHEEL_WIDTH = 26;

export interface BuggyParts {
  readonly root: Mesh;
  /** Steering pivots for the two front wheels. */
  readonly steering: readonly TransformNode[];
  /** Every wheel's spinner, turned about its local X axis (the axle) as the buggy rolls. */
  readonly wheels: readonly TransformNode[];
}

export interface BuggyMaterials {
  readonly frame: Material;
  readonly cage: Material;
  readonly tyre: Material;
  readonly seat: Material;
  readonly crate: Material;
}

/** Flat scrap-industrial finish shared by every buggy in a scene. */
export function buggyMaterials(scene: Scene): BuggyMaterials & { dispose(): void } {
  const flat = (name: string, colour: string) => {
    const material = new StandardMaterial(`buggy:${name}`, scene);
    material.diffuseColor = Color3.FromHexString(colour);
    material.specularColor = Color3.Black();
    return material;
  };

  const materials = {
    frame: flat('frame', '#b0683c'),
    cage: flat('cage', '#4f5250'),
    tyre: flat('tyre', '#2a2a28'),
    seat: flat('seat', '#6b4a35'),
    crate: flat('crate', '#9b7048'),
  };
  return {
    ...materials,
    dispose: () => Object.values(materials).forEach((material) => material.dispose()),
  };
}

/**
 * Original procedural light scrap buggy, centred on the chassis with +Z forward, in centimetres.
 * An open tub on four chunky wheels, a roll cage, one seat and a small cargo rack behind it.
 * Pass a single material for a placement preview.
 */
export function buggyGeometry(
  scene: Scene,
  id: string,
  materials: BuggyMaterials | Material,
): BuggyParts {
  const pick = (key: keyof BuggyMaterials): Material =>
    'frame' in materials ? (materials as BuggyMaterials)[key] : (materials as Material);

  const root = new Mesh(`vehicle:${id}`, scene);

  const box = (
    name: string,
    material: keyof BuggyMaterials,
    size: readonly [number, number, number],
    at: readonly [number, number, number],
    parent: TransformNode = root,
  ) => {
    const part = MeshBuilder.CreateBox(
      `${id}:${name}`,
      { width: size[0], height: size[1], depth: size[2] },
      scene,
    );
    part.parent = parent;
    part.position.set(...at);
    part.material = pick(material);
    return part;
  };

  const width = buggy.width * 100,
    length = buggy.length * 100;
  // Tub floor, side rails, nose and tail.
  box('floor', 'frame', [width - 20, 10, length - 30], [0, -12, 0]);
  for (const side of [-1, 1])
    box(`rail-${side}`, 'frame', [8, 26, length - 40], [side * (width / 2 - 14), 2, 0]);
  box('nose', 'frame', [width - 30, 30, 26], [0, 0, length / 2 - 18]);
  box('bumper', 'cage', [width - 10, 10, 10], [0, -6, length / 2 - 2]);
  box('tail', 'frame', [width - 30, 24, 16], [0, -2, -length / 2 + 14]);
  // Roll cage: four posts, two hoops and a spine.
  for (const side of [-1, 1]) {
    box(`front-post-${side}`, 'cage', [6, 100, 6], [side * 58, 50, 32]);
    box(`rear-post-${side}`, 'cage', [6, 100, 6], [side * 58, 50, -52]);
    box(`top-rail-${side}`, 'cage', [6, 6, 90], [side * 58, 100, -10]);
  }
  box('front-hoop', 'cage', [122, 6, 6], [0, 100, 32]);
  box('rear-hoop', 'cage', [122, 6, 6], [0, 100, -52]);
  // Seat, steering column and wheel.
  box('seat', 'seat', [52, 12, 46], [0, 2, -24]);
  box('backrest', 'seat', [52, 56, 10], [0, 30, -48]);
  box('steering-column', 'cage', [5, 5, 40], [0, 26, 24]).rotation.x = 0.7;
  const steeringWheel = MeshBuilder.CreateTorus(
    `${id}:steering-wheel`,
    { diameter: 30, thickness: 4, tessellation: 16 },
    scene,
  );
  steeringWheel.parent = root;
  steeringWheel.position.set(0, 40, 10);
  steeringWheel.rotation.x = -0.9;
  steeringWheel.material = pick('cage');
  // Cargo rack over the rear wheels.
  box('cargo-crate', 'crate', [70, 34, 36], [0, 18, -length / 2 + 26]);
  const steering: TransformNode[] = [];
  const wheels: TransformNode[] = [];
  const diameter = buggy.wheelRadius * 200;
  for (const [index, x, z] of [
    [0, buggy.wheelX, buggy.wheelFrontZ],
    [1, -buggy.wheelX, buggy.wheelFrontZ],
    [2, buggy.wheelX, buggy.wheelRearZ],
    [3, -buggy.wheelX, buggy.wheelRearZ],
  ] as const) {
    const hub = new TransformNode(`${id}:hub-${index}`, scene);
    hub.parent = root;
    hub.position.set(x * 100, -BUGGY_REST_HEIGHT + diameter / 2, z * 100);
    if (index < 2) steering.push(hub);
    const spinner = new TransformNode(`${id}:spinner-${index}`, scene);
    spinner.parent = hub;
    const wheel = MeshBuilder.CreateCylinder(
      `${id}:wheel-${index}`,
      { diameter, height: WHEEL_WIDTH, tessellation: 14 },
      scene,
    );
    wheel.parent = spinner;
    wheel.rotation.z = Math.PI / 2;
    wheel.material = pick('tyre');
    // A bar across the outer face shows the wheel turning. The cylinder's +Y points to local -X.
    const cap = MeshBuilder.CreateBox(
      `${id}:hub-cap-${index}`,
      { width: diameter * 0.55, height: 4, depth: 8 },
      scene,
    );
    cap.parent = wheel;
    cap.position.y = -Math.sign(x) * (WHEEL_WIDTH / 2);
    cap.material = pick('cage');
    wheels.push(spinner);
  }
  return { root, steering, wheels };
}
