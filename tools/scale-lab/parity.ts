import { DenseEngine, LineEngine, type Shape } from './engines.ts';
const s: Shape = { lanes: 43, run: 10, perNet: 2, recipeTicks: 80, source: 800, primed: 0 };
for (const t of process.argv.slice(2).map(Number)) {
  const row: Record<string, unknown> = { tick: t };
  for (const E of [DenseEngine, LineEngine]) {
    const e = new E(s);
    for (let i = 0; i < t; i++) e.step();
    row[E.name] = [e.made(), e.delivered()];
  }
  console.log(JSON.stringify(row));
}
