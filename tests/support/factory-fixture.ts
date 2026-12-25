import { emptyTransport } from '@content/transport';
import { REGIONAL_OPENING } from '@content/opening';
import {
  isExtractor,
  type FactoryCommand,
  type MachineKind,
  type PlaceableKind,
} from '@contracts/factory';
import type { FluidCommand, WaterBatch } from '@contracts/environment';
import type { ItemStack, WorldResources } from '@contracts/simulation';
import type { ConveyorTurn } from '@contracts/transport';
import type { QuarterTurn, WorldDefinition } from '@contracts/world';
import { makeBuilding } from '@simulation/construction';
import { advanceResearch } from '@simulation/domain/research';
import { emptyInventory, transact } from '@simulation/domain/inventory';
import { newMachine, type FactoryContext, type FactorySystem } from '@simulation/factory';
import { newOpening } from '@simulation/opening';
import type { SimulationEntity } from '@simulation/opening-context';

/** Watts too small to matter. */
export const TRACE = 1e-3;
/** Quick enough that a script completes some of them. */
const technologies = REGIONAL_OPENING.technologies.map((t) => ({ ...t, seconds: t.seconds / 25 }));
const CATALOGUE = { ...REGIONAL_OPENING, technologies };
const { content } = CATALOGUE;
const RESEARCH = ['sorting-logistics', 'pollution-mitigation', 'coal-power', 'storage'];

/** Leaves out what rounding left behind. */
const drops = (batches: readonly WaterBatch[]) => batches.filter(({ volume }) => volume > 1e-6);

/** Without work or returns that amount to anything, an update to the land changes nothing. */
function settledEpoch(environment: WorldResources['environment']) {
  const epoch = environment?.epoch;
  if (!epoch || epoch.recovery) return epoch;
  const work = epoch.work.filter(({ positive, negative }) => positive + negative > 1e-6);
  const returns = Object.entries(epoch.returns).filter(([, amount]) => amount > 1e-6);
  return work.length || returns.length ? epoch : undefined;
}

type System = Pick<
  FactorySystem,
  'command' | 'step' | 'finishStep' | 'summary' | 'advanceEnvironment'
> &
  Partial<Pick<FactorySystem, 'layoutChanged'>>;

/**
 * One factory with its own records, so two implementations can run the same script. Call `start`
 * once the first buildings are in place.
 */
export function factoryFixture(
  definition: WorldDefinition,
  create: (context: FactoryContext) => System,
) {
  const resources: WorldResources = {
    worldId: definition.id,
    playerId: 'player',
    tick: 0,
    stepSeconds: 0.05,
    nextEntityId: 1,
    research: Object.fromEntries(
      technologies.flatMap((t) =>
        RESEARCH.includes(t.id)
          ? []
          : [[t.id, { unlocked: true, work: t.seconds, consumed: {} }] as const],
      ),
    ),
    productionTotals: {},
    extractionTotals: {},
    factory: { connections: [] },
  };
  const player: SimulationEntity = {
    id: 'player',
    kind: 'player',
    slot: 0,
    generation: 0,
    dirty: 0,
    inventory: emptyInventory(),
    opening: newOpening(),
    transform: { position: { x: 0, y: 0, z: 0 }, facing: 0, moving: false, sprinting: false },
  };
  const deposits = (['scrap', 'coal', 'iron-ore', 'lithium-salt', 'silica'] as const).map(
    (kind, at): SimulationEntity => ({
      id: `deposit:${at}`,
      kind: 'deposit',
      slot: 1000 + at,
      generation: 0,
      dirty: 0,
      // The gated ones are open on poor land, and still sealed.
      deposit: { kind, quantity: 15, ...(kind === 'lithium-salt' ? { opened: true } : {}) },
      transform: { position: { x: at, y: 0, z: 0 }, facing: 0, moving: false, sprinting: false },
    }),
  );
  const entities: SimulationEntity[] = [];

  const get = (id: string) => [...entities, ...deposits].find((entity) => entity.id === id);

  const context: FactoryContext = {
    catalogue: CATALOGUE,
    player,
    definition,
    resources,
    machines: entities,
    piles: [],
    get,
    mark: () => undefined,
    allocateId: (prefix) => `${prefix}:${resources.nextEntityId++}`,
    add: (data) => entities.push({ ...data, slot: entities.length + 1, generation: 0, dirty: 0 }),
    remove: (id) =>
      entities.splice(
        entities.findIndex((entity) => entity.id === id),
        1,
      ),
    deposits: () => [],
  };
  let system: System;
  const queue = player.opening!.researchQueue;
  queue.push(...RESEARCH);

  let researched = 0;

  return {
    definition,
    get system() {
      return system;
    },
    start() {
      system = create(context);
    },
    get researched() {
      return researched;
    },
    entities,
    player,
    deposits,
    resources,
    get,
    add(
      kind: PlaceableKind,
      column: number,
      row: number,
      {
        site = 0,
        rotation = 0,
        turn,
      }: { site?: number; rotation?: QuarterTurn; turn?: ConveyorTurn } = {},
    ) {
      const id = context.allocateId('building');
      const deposit = isExtractor(kind) ? deposits[site].id : null;
      const entity: SimulationEntity = {
        id,
        kind: 'building',
        slot: entities.length + 1,
        generation: 0,
        dirty: 0,
        building: {
          ...makeBuilding(definition, id, kind, { column, row }, rotation),
          ...(turn ? { pipeTurn: turn } : {}),
        },
        ...(kind === 'conveyor'
          ? { transport: emptyTransport() }
          : { machine: newMachine(kind as MachineKind, id, deposit) }),
      };
      entities.push(entity);
      return entity;
    },
    command(command: FactoryCommand | FluidCommand, bag: readonly ItemStack[]) {
      const id = 'target' in command ? command.target : 'from' in command ? command.from : null;
      if (id) player.transform!.position = { ...get(id)!.building!.position };
      if ('cell' in command)
        player.transform!.position = {
          ...makeBuilding(definition, 'at', 'pipe', command.cell, 0).position,
        };
      player.inventory = emptyInventory();
      transact(player.inventory, [], bag, content);
      return { ...system.command(command), inventory: player.inventory };
    },
    step() {
      while (!system.advanceEnvironment());
      const labs = system.step(0.05);
      if (advanceResearch(queue, resources.research, labs, 0.05, technologies, content))
        researched++;
      system.finishStep(0.05);
      resources.tick++;
      return labs.filter(({ rate }) => rate > TRACE).map(({ id, rate }) => ({ id, rate }));
    },
    /** Everything a save or the interface can see. */
    state() {
      const summary = system.summary(true);
      // A drained battery can keep a trace of charge on one side only, so ignore what it powers.
      const starved = new Set(
        entities.flatMap(({ id, machine }) =>
          machine?.requested && machine.allocated < TRACE ? [id] : [],
        ),
      );
      return {
        entities: entities.map((entity) => {
          const { machine } = entity;
          if (!machine) return entity;
          const { utility } = machine;
          return {
            ...entity,
            machine: {
              ...machine,
              ...(starved.has(entity.id) ? { status: 'no-power' } : {}),
              ...(utility
                ? {
                    utility: {
                      ...utility,
                      water: drops(utility.water),
                      clean: drops(utility.clean),
                    },
                  }
                : {}),
            },
          };
        }),
        deposits,
        resources: {
          ...resources,
          environment: { ...resources.environment, epoch: settledEpoch(resources.environment) },
        },
        summary: {
          ...summary,
          opening: undefined,
          // Belts are compared by their records.
          transport: undefined,
          // Counts land at full health, where rounding decides. The land itself is in resources.
          environment: { ...summary.environment, restored: undefined },
          alerts: summary.alerts!.filter(({ id }) => !starved.has(id)),
        },
        evidence: { ...summary.opening, extractor: undefined, recycler: undefined },
      };
    },
  };
}

export type FactoryFixture = ReturnType<typeof factoryFixture>;
