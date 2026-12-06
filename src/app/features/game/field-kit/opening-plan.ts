import { LEGACY_OPENING, openingCatalogue, type OpeningRecipe } from '@content/opening';
import type { ItemStack } from '@contracts/simulation';
import type { WorldView } from '@contracts/world';

export type OpeningDestination =
  | { kind: 'research'; id: string }
  | { kind: 'craft'; id: string; quantity: number }
  | { kind: 'inventory'; item: string }
  | { kind: 'factory' | 'plan' };

export type MaterialGoal =
  | Extract<OpeningDestination, { kind: 'research' | 'craft' }>
  | {
      kind: 'workshop';
      stage: 'minifab' | 'extraction' | 'line';
      generator?: 'wind-turbine' | 'solar-panel';
    };

export function catalogueFor(world: WorldView | null | undefined) {
  return openingCatalogue(world?.opening?.contentVersion) ?? LEGACY_OPENING;
}

export function materialPlan(world: WorldView | null, goal: MaterialGoal) {
  const catalogue = catalogueFor(world);
  const opening = world?.opening;
  const stock = world?.inventory ?? {};
  const research = new Map<string, readonly ItemStack[]>();
  const construction: { recipe: OpeningRecipe; quantity: number }[] = [];

  const unlocked = (id: string) => !!opening?.ledgers[id]?.unlocked;

  const planResearch = (id: string, includePrerequisites: boolean) => {
    if (unlocked(id) || research.has(id)) return;
    const tech = catalogue.technologies.find((entry) => entry.id === id);
    if (!tech) return;
    if (includePrerequisites) tech.requires.forEach((required) => planResearch(required, true));
    const consumed = opening?.ledgers[id]?.consumed ?? {};
    research.set(
      id,
      tech.costs.flatMap(({ item, quantity }) => {
        const unpaid = quantity - (consumed[item] ?? 0);
        return unpaid > 0 ? [{ item, quantity: unpaid }] : [];
      }),
    );
  };

  const planCraft = (id: string, quantity: number, includeResearch: boolean) => {
    const recipe = catalogue.recipes.find((entry) => entry.id === id);
    if (!recipe || quantity <= 0) return;
    if (includeResearch) planResearch(recipe.technology, true);
    construction.push({ recipe, quantity });
  };

  if (goal.kind === 'research') planResearch(goal.id, false);
  else if (goal.kind === 'craft') planCraft(goal.id, goal.quantity, false);
  else if (goal.stage === 'minifab') {
    if (!opening?.state.minifab.owned) planCraft('base-minifab', 1, true);
  } else {
    const owns = (item: string) =>
      (stock[item] ?? 0) > 0 || world?.buildings.some((building) => building.buildingId === item);

    const hasRenewable = owns('wind-turbine') || owns('solar-panel');
    if (!hasRenewable) planCraft('assemble-' + (goal.generator ?? 'wind-turbine'), 1, true);
    if (!owns('extractor')) planCraft('assemble-extractor', 1, true);
    const line = goal.stage === 'line';
    if (line) {
      if (!owns('recycler')) planCraft('assemble-recycler', 1, true);
      const extractor = world?.factory?.opening?.extractor?.id;
      const recycler = world?.factory?.opening?.recycler?.id;
      const direct =
        extractor &&
        recycler &&
        world?.factory?.transport?.connections.some(
          (edge) => edge.from === extractor && edge.to === recycler,
        );
      if (!direct && catalogue !== LEGACY_OPENING && !owns('conveyor'))
        planCraft('assemble-conveyor', 1, true);
    }
    const wired = new Set<string>();
    const neighbours = new Map<string, string[]>();
    for (const { from, to } of world?.factory?.connections ?? []) {
      const sources = neighbours.get(to) ?? [];
      const destinations = neighbours.get(from) ?? [];
      sources.push(from);
      destinations.push(to);
      neighbours.set(to, sources);
      neighbours.set(from, destinations);
    }
    const renewables =
      world?.buildings.filter(
        (b) => b.buildingId === 'solar-panel' || b.buildingId === 'wind-turbine',
      ) ?? [];
    const connected = new Set(renewables.map((b) => b.id));
    const queue = [...connected];
    for (const id of queue)
      for (const other of neighbours.get(id) ?? []) {
        if (!connected.has(other)) {
          connected.add(other);
          queue.push(other);
        }
      }
    for (const b of world?.buildings ?? []) if (connected.has(b.id)) wired.add(b.buildingId);
    const cables = Number(!wired.has('extractor')) + Number(line && !wired.has('recycler'));
    planCraft('assemble-power-connection', cables - (stock['power-connection'] ?? 0), true);
  }

  const required = new Map<string, number>();

  const add = ({ item, quantity }: ItemStack) =>
    required.set(item, (required.get(item) ?? 0) + quantity);

  for (const costs of research.values()) costs.forEach(add);
  for (const { recipe, quantity } of construction)
    recipe.inputs.forEach((input) =>
      add({ item: input.item, quantity: quantity * input.quantity }),
    );

  const direct = [...required].map(([item, quantity]) => ({
    item,
    quantity,
    available: stock[item] ?? 0,
  }));
  const recipes = catalogue.recipes.filter((recipe) => recipe.handcraft || recipe.minifab);
  const ordered = new Map<string, OpeningRecipe | undefined>();
  const visiting = new Set<string>();

  const visit = (item: string) => {
    if (visiting.has(item) || ordered.has(item)) return;
    visiting.add(item);
    const recipe = recipes.find(
      (entry) => entry.outputs.length === 1 && entry.outputs[0].item === item,
    );
    recipe?.inputs.forEach((input) => visit(input.item));
    visiting.delete(item);
    ordered.set(item, recipe);
  };

  required.forEach((_, item) => visit(item));
  const missing: ItemStack[] = [];
  const precursorBatches: { recipe: OpeningRecipe; quantity: number }[] = [];
  const unavailable = new Set<string>();
  for (const [item, recipe] of [...ordered].reverse()) {
    const quantity = Math.max(0, (required.get(item) ?? 0) - (stock[item] ?? 0));
    if (!quantity) continue;
    missing.push({ item, quantity });
    if (!recipe) continue;
    const batches = Math.ceil(quantity / recipe.outputs[0].quantity);
    if (!unlocked(recipe.technology)) unavailable.add(recipe.technology);
    precursorBatches.push({ recipe, quantity: batches });
    recipe.inputs.forEach((input) => add({ item: input.item, quantity: input.quantity * batches }));
  }
  for (const { recipe } of construction)
    if (!unlocked(recipe.technology)) unavailable.add(recipe.technology);
  for (const id of research.keys()) {
    const tech = catalogue.technologies.find((entry) => entry.id === id);
    for (const required of tech?.requires ?? []) if (!unlocked(required)) unavailable.add(required);
  }

  const mini = opening?.state.minifab;
  const handcraft = opening?.state.handcraft;
  const expected = [...(mini?.output ?? [])];
  for (const operation of [handcraft, mini?.job])
    expected.push(...(recipes.find((recipe) => recipe.id === operation?.recipe)?.outputs ?? []));

  const competing = new Set<string>();
  for (const id of opening?.state.researchQueue ?? []) {
    if (research.has(id)) continue;
    const tech = catalogue.technologies.find((entry) => entry.id === id);
    for (const cost of tech?.costs ?? [])
      if (
        cost.quantity > (opening?.ledgers[id]?.consumed[cost.item] ?? 0) &&
        required.has(cost.item) &&
        stock[cost.item]
      )
        competing.add(cost.item);
  }
  if (mini?.request && (goal.kind !== 'craft' || mini.request.recipe !== goal.id))
    for (const { item } of recipes.find((recipe) => recipe.id === mini.request?.recipe)?.inputs ??
      [])
      if (required.has(item) && stock[item]) competing.add(item);

  const next = (mini?.owned ? precursorBatches : [...precursorBatches].reverse()).find(
    ({ recipe }) =>
      unlocked(recipe.technology) &&
      (mini?.owned
        ? recipe.minifab
        : recipe.handcraft &&
          recipe.inputs.every(({ item, quantity }) => (stock[item] ?? 0) >= quantity)),
  );
  const shortcut: OpeningDestination | undefined = next && {
    kind: 'craft',
    id: next.recipe.id,
    quantity: mini?.owned
      ? next.quantity
      : Math.min(
          next.quantity,
          ...next.recipe.inputs.map(({ item, quantity }) =>
            Math.floor((stock[item] ?? 0) / quantity),
          ),
        ),
  };
  return {
    research: [...research],
    construction,
    direct,
    missing,
    expected,
    competing: [...competing],
    rawScrap: missing.find(({ item }) => item === 'scrap')?.quantity ?? 0,
    unavailable: [...unavailable],
    shortcut,
  };
}
