import zlib from 'node:zlib';
import { LineEngine, entitiesPerLane, type Shape } from './engines.ts';

/** Copy and compress the whole state of a running factory, as a save would. */
const entities = Number(process.argv[2] ?? 1e6);
const shape: Shape = { lanes: 0, run: 10, perNet: 4, recipeTicks: 20, source: Infinity, primed: 0, scatter: true };
shape.lanes = Math.round(entities / entitiesPerLane(shape));
const engine = new LineEngine(shape);
for (let i = 0; i < 400; i++) engine.step();
const arrays = (value: object): Uint8Array[] =>
  Object.values(value).flatMap((v) => ArrayBuffer.isView(v) ? [new Uint8Array(v.buffer, v.byteOffset, v.byteLength)] : v && typeof v === 'object' && 'remaining' in v ? arrays(v) : []);
let start = performance.now();
const copy = Buffer.concat(arrays(engine).map((a) => a.slice()));
const copyMs = performance.now() - start;
start = performance.now();
const packed = zlib.gzipSync(copy, { level: 1 });
console.log({ entities, MB: +(copy.length / 1e6).toFixed(1), copyMs: +copyMs.toFixed(1), gzipMB: +(packed.length / 1e6).toFixed(1), gzipMs: Math.round(performance.now() - start) });
