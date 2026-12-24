type Vertex = readonly [x: number, y: number, z: number];

const STEM = [0.42, 0.6, 0.26, 1] as const;
/** Petals and the middle of the head take the colour of the flower. */
const PETAL = [1, 1, 1, 1] as const;
const HEART = [0.8, 0.62, 0.35, 1] as const;

const PETALS = 5;
const HEAD = 0.86;

/** A placeholder flower one unit tall: a three-sided stem under five folded petals. */
export function flowerGeometry(): {
  positions: number[];
  indices: number[];
  normals: number[];
  colours: number[];
} {
  const positions: number[] = [],
    indices: number[] = [],
    normals: number[] = [],
    colours: number[] = [];

  /** Corners run clockwise as seen from the side the triangle faces. */
  function triangle(
    a: Vertex,
    b: Vertex,
    c: Vertex,
    colour: typeof STEM | typeof PETAL | typeof HEART,
  ) {
    const [ux, uy, uz] = b.map((value, i) => value - a[i]);
    const [vx, vy, vz] = c.map((value, i) => value - a[i]);
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...normal);
    for (const vertex of [a, b, c]) {
      indices.push(positions.length / 3);
      positions.push(...vertex);
      normals.push(...normal.map((value) => value / length));
      colours.push(...colour);
    }
  }

  const around = (angle: number, radius: number, y: number): Vertex => [
    Math.cos(angle) * radius,
    y,
    Math.sin(angle) * radius,
  ];

  for (let side = 0; side < 3; side++) {
    const from = (side / 3) * Math.PI * 2,
      to = ((side + 1) / 3) * Math.PI * 2;
    triangle(around(from, 0.035, 0), around(from, 0.025, HEAD), around(to, 0.025, HEAD), STEM);
    triangle(around(from, 0.035, 0), around(to, 0.025, HEAD), around(to, 0.035, 0), STEM);
  }
  for (let petal = 0; petal < PETALS; petal++) {
    const middle = (petal / PETALS) * Math.PI * 2,
      half = (Math.PI / PETALS) * 0.86;
    const root: Vertex = [0, HEAD, 0],
      tip = around(middle, 0.44, 0.93);
    // The outer corners stand above the fold, so each half catches the light differently.
    triangle(root, tip, around(middle - half, 0.3, 1), PETAL);
    triangle(root, around(middle + half, 0.3, 1), tip, PETAL);
    triangle(
      [0, 0.98, 0],
      around(middle + Math.PI / PETALS, 0.1, 0.92),
      around(middle - Math.PI / PETALS, 0.1, 0.92),
      HEART,
    );
  }
  return { positions, indices, normals, colours };
}
