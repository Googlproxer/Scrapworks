import { LEGACY_OPENING, REGIONAL_OPENING, REVISED_OPENING } from '@content/opening';
import { outstandingResearch, technologyTree } from './technology-tree';

describe('Technology tree layout and outstanding work', () => {
  it('keeps orthogonal prerequisite routes outside the cards of every supported catalogue', () => {
    for (const catalogue of [LEGACY_OPENING, REVISED_OPENING, REGIONAL_OPENING]) {
      const { nodes, edges } = technologyTree(catalogue.technologies);
      expect(nodes).toHaveLength(catalogue.technologies.length);
      expect(edges).toHaveLength(catalogue.technologies.flatMap((tech) => tech.requires).length);
      for (const edge of edges) {
        const commands = edge.path.split(/\s+/);
        let x = Number(commands[1]);
        let y = Number(commands[2]);
        for (let index = 3; index < commands.length; index += 2) {
          const direction = commands[index];
          expect(['H', 'V']).toContain(direction);
          const coordinate = Number(commands[index + 1]);
          const nextX = direction === 'H' ? coordinate : x;
          const nextY = direction === 'V' ? coordinate : y;
          const throughCard = nodes.some((node) =>
            direction === 'H'
              ? y > node.y &&
                y < node.y + 88 &&
                Math.max(x, nextX) > node.x &&
                Math.min(x, nextX) < node.x + 184
              : x > node.x &&
                x < node.x + 184 &&
                Math.max(y, nextY) > node.y &&
                Math.min(y, nextY) < node.y + 88,
          );
          expect(throughCard, edge.path).toBe(false);
          x = nextX;
          y = nextY;
        }
      }
    }
  });

  it('deduplicates a branching path and stops each branch at researched nodes', () => {
    const ledger = { 'material-recovery': { unlocked: true } };
    const catalogue = REVISED_OPENING.technologies;
    const result = outstandingResearch('mini-fabrication', catalogue, ledger);
    expect(result.nodes).toEqual(
      new Set([
        'mini-fabrication',
        'mechanical-assembly',
        'electrical-assembly',
        'material-recovery',
      ]),
    );
    expect(result.edges).toEqual(
      new Set([
        'mechanical-assembly:mini-fabrication',
        'electrical-assembly:mini-fabrication',
        'material-recovery:mechanical-assembly',
        'material-recovery:electrical-assembly',
      ]),
    );
    expect(result.available).toEqual(new Set(['mechanical-assembly', 'electrical-assembly']));
    expect(outstandingResearch('material-recovery', catalogue, ledger).edges.size).toBe(0);
    expect(outstandingResearch(null, catalogue, ledger).nodes.size).toBe(0);
  });
});
