import type { OpeningCatalogue, OpeningTechnology } from '@content/opening';
import type { InventoryData, ItemStack } from '@contracts/simulation';
import type { TestingCheckpointId } from '@contracts/testing-checkpoint';
import { emptyInventory, planTransaction } from './domain/inventory';

const firstFactory = [
  'mini-fabrication',
  'solar-power',
  'wind-power',
  'mixed-recycling',
  'basic-fabrication',
  'extraction',
];
const sortingLabs = [...firstFactory, 'sorting-logistics'];
const targets: Record<TestingCheckpointId, readonly string[]> = {
  'first-factory': firstFactory,
  'sorting-labs': sortingLabs,
  restoration: [...sortingLabs, 'greenhouse', 'pollution-mitigation'],
};

const eightBatches = new Set([
  'assemble-conveyor',
  'assemble-pipe',
  'assemble-power-connection',
  'basic-research-kit',
]);

export function planTestingCheckpoint(
  checkpoint: TestingCheckpointId,
  catalogue: OpeningCatalogue,
  inventory: InventoryData,
): { technologies: readonly OpeningTechnology[]; slots: InventoryData['slots'] } | null {
  const technologies = new Map(
    catalogue.technologies.map((technology) => [technology.id, technology]),
  );
  const required = new Set<string>();

  function include(id: string): void {
    if (required.has(id)) return;
    const technology = technologies.get(id);
    if (!technology) throw new Error(`Unknown checkpoint technology: ${id}`);
    required.add(id);
    technology.requires.forEach(include);
  }

  targets[checkpoint].forEach(include);
  if (technologies.has('basic-logistics')) include('basic-logistics');

  const materials: ItemStack[] = [{ item: 'scrap', quantity: 50 }];
  if (checkpoint === 'restoration') materials.push({ item: 'coal', quantity: 20 });
  for (const recipe of catalogue.recipes) {
    if (!recipe.handcraft || !required.has(recipe.technology)) continue;
    const batches = eightBatches.has(recipe.id) ? 8 : 1;
    for (const { item, quantity } of recipe.inputs) {
      materials.push({ item, quantity: quantity * batches });
    }
  }
  const slots = planTransaction(
    emptyInventory(inventory.slots.length),
    [],
    materials,
    catalogue.content,
  );
  return (
    slots && {
      technologies: catalogue.technologies.filter((technology) => required.has(technology.id)),
      slots,
    }
  );
}
