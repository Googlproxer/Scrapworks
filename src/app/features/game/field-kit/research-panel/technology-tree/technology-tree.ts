import type { OpeningTechnology } from '@content/opening';
import { researchPrerequisitesMet } from '@core/research-prerequisites';

const positions: Readonly<Record<string, readonly [column: number, row: number]>> = {
  'improvised-tools': [0, 2],
  'material-recovery': [1, 2],
  'mechanical-assembly': [2, 1],
  'electrical-assembly': [2, 3],
  extraction: [3, 0],
  'basic-fabrication': [3, 1],
  'mini-fabrication': [3, 2],
  'mixed-recycling': [3, 3],
  'basic-logistics': [3, 4],
  'electrical-engineering': [3, 5],
  'medium-fabrication': [4, 1],
  'personal-transport': [4, 2],
  'wind-power': [4, 5],
  'solar-power': [4, 6],
  'laboratory-research': [5, 1],
  'water-treatment': [6, 2],
  'sorting-logistics': [6, 3],
  'power-pylons': [6, 4],
  storage: [6, 5],
  'coal-power': [6, 6],
  'ore-smelting': [7, 4],
  'electric-smelting': [8, 3],
  'advanced-fabrication': [6, 1],
  'depot-storage': [8, 1],
  'deep-extraction': [8, 4],
  greenhouse: [7, 2],
  canning: [7, 3],
  'heated-greenhouse': [8, 2],
  ceramics: [8, 5],
  horticulture: [9, 2],
  glasshouse: [10, 2],
  'pollution-mitigation': [7, 6],
};

/** Top margin that keeps the first row clear of the legend and view tools floating over the tree. */
const TOP = 64;

export const technologyEdgeKey = (from: string, to: string) => from + ':' + to;

export function outstandingResearch(
  selected: string | null,
  technologies: readonly OpeningTechnology[],
  ledgers: Readonly<Record<string, { readonly unlocked: boolean }>>,
) {
  const byId = new Map(technologies.map((tech) => [tech.id, tech]));
  const nodes = new Set<string>();
  const edges = new Set<string>();
  const available = new Set<string>();

  const visit = (id: string) => {
    const tech = byId.get(id);
    if (!tech || nodes.has(id)) return;
    nodes.add(id);
    if (ledgers[id]?.unlocked) return;
    if (researchPrerequisitesMet(tech, ledgers)) available.add(id);
    for (const from of tech.requires) {
      edges.add(technologyEdgeKey(from, id));
      visit(from);
    }
  };

  if (selected) visit(selected);
  return { nodes, edges, available };
}

function curatedTree(technologies: readonly OpeningTechnology[]) {
  const columnWidth = 260;
  const rowHeight = 134;
  const nodes = technologies.map((technology) => {
    const [column, row] = positions[technology.id];
    return { technology, x: 24 + column * columnWidth, y: TOP + row * rowHeight };
  });
  const byId = new Map(nodes.map((node) => [node.technology.id, node]));
  const dependencies = nodes.flatMap((node) =>
    node.technology.requires.map((from) => ({ from, to: node.technology.id })),
  );
  const gutters = new Map<number, number>();

  const nextGutter = (x: number) => {
    const lane = gutters.get(x) ?? 0;
    gutters.set(x, lane + 1);
    return x + 7 + lane * 4;
  };

  const rows = Math.max(...technologies.map((tech) => positions[tech.id][1])) + 1;
  const channels = Array.from(
    { length: rows * 9 },
    (_, index) => TOP + Math.floor(index / 9) * rowHeight + 92 + (index % 9) * 4,
  );
  const usedChannels = new Set<number>();
  const edges = dependencies.map(({ from, to }, index) => {
    const a = byId.get(from)!;
    const b = byId.get(to)!;
    const outputs = dependencies.filter((edge) => edge.from === from);
    const sy =
      a.y + 14 + (60 * (outputs.findIndex((edge) => edge.to === to) + 1)) / (outputs.length + 1);
    const ty =
      b.y +
      14 +
      (60 * (b.technology.requires.indexOf(from) + 1)) / (b.technology.requires.length + 1);
    const sx = a.x + 184;
    const exit = nextGutter(sx);
    if (b.x - a.x === columnWidth) {
      return { from, to, path: `M ${sx} ${sy} H ${exit} V ${ty} H ${b.x}` };
    }
    const entry = nextGutter(b.x - columnWidth + 184);
    const midpoint = (sy + ty) / 2;
    const channel =
      channels
        .filter((y) => !usedChannels.has(y))
        .sort((left, right) => Math.abs(left - midpoint) - Math.abs(right - midpoint))[0] ??
      TOP + rows * rowHeight + index * 4;
    usedChannels.add(channel);
    return { from, to, path: `M ${sx} ${sy} H ${exit} V ${channel} H ${entry} V ${ty} H ${b.x}` };
  });
  return {
    nodes,
    edges,
    width: Math.max(...nodes.map((node) => node.x)) + columnWidth - 24,
    height: Math.max(TOP + rows * rowHeight, ...usedChannels) + 8,
  };
}

interface Vertex {
  id: string;
  rank: number;
  before: string[];
  after: string[];
}

/** Static layered DAG: dummy vertices reserve clear lanes for edges spanning several columns. */
export function technologyTree(technologies: readonly OpeningTechnology[]) {
  if (
    technologies.length &&
    technologies.every(
      (technology) =>
        positions[technology.id] &&
        technology.requires.every(
          (from) => positions[from] && positions[from][0] < positions[technology.id][0],
        ),
    )
  )
    return curatedTree(technologies);
  if (!technologies.length) return { nodes: [], edges: [], width: 0, height: 0 };
  const vertices = new Map<string, Vertex>();

  const rank = (technology: OpeningTechnology): number => {
    const previous = vertices.get(technology.id);
    if (previous) return previous.rank;
    const value = technology.requires.length
      ? 1 +
        Math.max(...technology.requires.map((id) => rank(technologies.find((t) => t.id === id)!)))
      : 0;
    vertices.set(technology.id, { id: technology.id, rank: value, before: [], after: [] });
    return value;
  };

  technologies.forEach(rank);
  const edges = technologies.flatMap((technology) =>
    technology.requires.map((from) => {
      const chain = [from];
      for (let column = vertices.get(from)!.rank + 1; column < rank(technology); column++) {
        const id = `${from}:${technology.id}:${column}`;
        vertices.set(id, { id, rank: column, before: [], after: [] });
        chain.push(id);
      }
      chain.push(technology.id);
      for (let index = 1; index < chain.length; index++) {
        vertices.get(chain[index - 1])!.after.push(chain[index]);
        vertices.get(chain[index])!.before.push(chain[index - 1]);
      }
      return { from, to: technology.id, chain };
    }),
  );
  const columns = Array.from(
    { length: Math.max(...[...vertices.values()].map((v) => v.rank)) + 1 },
    (_, column) => [...vertices.values()].filter((v) => v.rank === column),
  );
  // Stable barycentre sweeps reduce crossings without reacting to live research state.
  for (let pass = 0; pass < 4; pass++) {
    const forward = pass % 2 === 0;
    for (const column of forward ? columns : [...columns].reverse()) {
      const position = new Map(
        columns.flatMap((entries) => entries.map((v, index) => [v.id, index] as const)),
      );

      const center = (v: Vertex) => {
        const neighbours = forward ? v.before : v.after;
        return neighbours.length
          ? neighbours.reduce((total, id) => total + position.get(id)!, 0) / neighbours.length
          : position.get(v.id)!;
      };

      column.sort((a, b) => center(a) - center(b));
    }
  }
  const rows = Math.max(...columns.map((column) => column.length));
  const points = new Map(
    columns.flatMap((column, x) =>
      column.map(
        (v, y) =>
          [v.id, { x: 24 + x * 244, y: TOP + (y + (rows - column.length) / 2) * 120 }] as const,
      ),
    ),
  );
  const nodes = technologies.map((technology) => ({ technology, ...points.get(technology.id)! }));
  return {
    nodes,
    width: columns.length * 244,
    height: rows * 120 + TOP,
    edges: edges.map(({ from, to, chain }) => {
      const start = points.get(from)!;
      let path = `M ${start.x + 184} ${start.y + 44}`;
      for (let index = 1; index < chain.length; index++) {
        const a = points.get(chain[index - 1])!,
          b = points.get(chain[index])!;
        const ax = a.x + (index === 1 ? 184 : 92),
          bx = b.x + (index === chain.length - 1 ? 0 : 92);
        const midpoint = (ax + bx) / 2;
        path += ` C ${midpoint} ${a.y + 44}, ${midpoint} ${b.y + 44}, ${bx} ${b.y + 44}`;
      }
      return { from, to, path };
    }),
  };
}
