import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { DenseEngine, LineEngine, entitiesPerLane, type Shape } from './engines.ts';

/**
 * Usage: node tools/scale-lab/bench.ts <entities,...> [flowing,backed] [run,...] [engines,...] [threads,...]
 * Each thread owns a separate region and all threads meet at the end of every tick.
 */
export type Kind = 'dense-ts' | 'line-ts' | 'dense-wasm' | 'line-wasm';
const wasm = path.join(import.meta.dirname, 'scale_lab.wasm');

export function build(kind: Kind, s: Shape): { step(): void; made(): number; bytes(): number } {
  if (kind === 'dense-ts') return new DenseEngine(s);
  if (kind === 'line-ts') return new LineEngine(s);
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(wasm)));
  const api = exports as unknown as {
    memory: WebAssembly.Memory; step(): void; made(): number;
    init(kind: number, lanes: number, run: number, perNet: number, recipe: number, source: number, primed: number, scatter: number): void;
  };
  api.init(kind === 'dense-wasm' ? 0 : 1, s.lanes, s.run, s.perNet, s.recipeTicks, s.source, s.primed, s.scatter ? 1 : 0);
  return { step: api.step, made: api.made, bytes: () => api.memory.buffer.byteLength };
}

const quantile = (v: Float64Array, q: number) => +[...v].sort((a, b) => a - b)[Math.floor((v.length - 1) * q)].toFixed(3);

if (isMainThread) {
  const list = (i: number, fallback: string) => (process.argv[i] ?? fallback).split(',');
  const sizes = list(2, '100000,1000000').map(Number), loads = list(3, 'flowing,backed');
  const runs = list(4, '10').map(Number), kinds = list(5, 'dense-ts,line-ts,dense-wasm,line-wasm') as Kind[];
  const threads = list(6, '1').map(Number);
  console.log(JSON.stringify({ cpu: os.cpus()[0].model, cores: os.cpus().length, node: process.version }));
  for (const entities of sizes) for (const load of loads) for (const run of runs) for (const kind of kinds) for (const count of threads) {
    const shape: Shape = { lanes: 0, run, perNet: 4, recipeTicks: load === 'flowing' ? 20 : 80, source: Infinity, primed: load === 'flowing' ? 0 : 400, scatter: true };
    shape.lanes = Math.round(entities / count / entitiesPerLane(shape));
    const warm = 400, ticks = entities > 2e6 ? 100 : 200;
    // Slots: 0 current tick, 1 threads finished, 2 total made, 3 bytes in KiB.
    const shared = new Int32Array(new SharedArrayBuffer(16));
    const workers = Array.from({ length: count }, () => new Worker(new URL(import.meta.url), { workerData: { shared, kind, shape, count, last: warm + ticks } }));
    await Promise.all(workers.map((w) => new Promise<void>((ready, fail) => { w.once('message', () => ready()); w.once('error', fail); })));
    const samples = new Float64Array(ticks);
    for (let tick = 1; tick <= warm + ticks; tick++) {
      const start = performance.now();
      Atomics.store(shared, 1, 0);
      Atomics.store(shared, 0, tick);
      Atomics.notify(shared, 0);
      for (let done = Atomics.load(shared, 1); done < count; done = Atomics.load(shared, 1)) Atomics.wait(shared, 1, done, 1000);
      if (tick > warm) samples[tick - warm - 1] = performance.now() - start;
    }
    await Promise.all(workers.map((w) => new Promise((end) => w.once('exit', end))));
    console.log(JSON.stringify({
      entities, load, run, kind, threads: count, p50: quantile(samples, 0.5), p95: quantile(samples, 0.95), max: quantile(samples, 1),
      made: shared[2], MB: +(shared[3] / 1024).toFixed(1),
    }));
  }
} else {
  const { shared, kind, shape, last } = workerData as { shared: Int32Array; kind: Kind; shape: Shape; last: number };
  const engine = build(kind, shape);
  parentPort!.postMessage('ready');
  for (let tick = 1; tick <= last; tick++) {
    for (let now = Atomics.load(shared, 0); now < tick; now = Atomics.load(shared, 0)) Atomics.wait(shared, 0, now);
    engine.step();
    if (tick === last) { Atomics.add(shared, 2, engine.made()); Atomics.add(shared, 3, Math.round(engine.bytes() / 1024)); }
    Atomics.add(shared, 1, 1);
    Atomics.notify(shared, 1);
  }
}
