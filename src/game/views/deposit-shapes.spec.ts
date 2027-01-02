import { RESOURCE_IDS, resourceGate } from '@content/resources';
import { DEPOSIT_COLLISION } from '@content/deposit-collision';
import { depositGeometry } from './deposit-shapes';

const shapes = RESOURCE_IDS.flatMap((kind) =>
  resourceGate(kind) === null
    ? [{ kind, sealed: false }]
    : [false, true].map((sealed) => ({ kind, sealed })),
);

const corners = ({ kind, sealed }: (typeof shapes)[number]) => {
  const positions = depositGeometry(kind, sealed).positions!;
  return Array.from({ length: positions.length / 3 }, (_, at) => ({
    edge: Math.hypot(positions[at * 3], positions[at * 3 + 2]),
    height: positions[at * 3 + 1],
  }));
};

it.each(shapes)('fits the $kind deposit around its collision (sealed: $sealed)', (shape) => {
  const { radius } = DEPOSIT_COLLISION as { radius: number };
  const points = corners(shape);
  const widest = Math.max(...points.map(({ edge }) => edge));
  // The model covers what it blocks, and a player at the edge stands clear of it.
  expect(widest).toBeGreaterThan(radius * 100);
  expect(widest).toBeLessThanOrEqual(85);
  // On the ground, without floating.
  const lowest = Math.min(...points.map(({ height }) => height));
  expect(lowest).toBeLessThanOrEqual(0.5);
  expect(lowest).toBeGreaterThan(-20);
});

it('draws a sealed deposit as another shape, not only another colour', () => {
  for (const { kind, sealed } of shapes)
    if (sealed)
      expect(depositGeometry(kind, true).positions).not.toEqual(depositGeometry(kind).positions);
});

it('keeps normals at unit length where a model is stretched or leans', () => {
  const normals = depositGeometry('tourmaline').normals!;
  for (let at = 0; at < normals.length; at += 3)
    expect(Math.hypot(normals[at], normals[at + 1], normals[at + 2])).toBeCloseTo(1);
});
