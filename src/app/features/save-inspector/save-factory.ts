import { FLUID_PORT_HEIGHT, fluidPorts } from '@content/environment';
import { buildingPort, MACHINERY_SPATIAL } from '@content/machinery-spatial';
import { ITEM_NAMES } from '@content/opening';
import { isResourceId, RESOURCES } from '@content/resources';
import { materialPorts } from '@content/transport';
import type { EntityData, ItemStack } from '@contracts/simulation';
import type { MaterialPort } from '@contracts/transport';
import type { BuildingView, GridCell, WorldPosition } from '@contracts/world';
import { cellKey } from '@core/world-grid';
import { automaticFluidRoutes, fluidPairKey } from '@simulation/fluid-topology';
import { automaticMaterialRoutes, materialEndpointsAlign } from '@simulation/transport-topology';
import { MACHINE_STATUS } from '../game/field-kit/machine-advice';
import { messageOf, type InspectedSave } from './inspected-save';

export type LinkMedium = 'items' | 'power' | 'water';

/** A connection as the save records it. */
export interface SavedLink {
  readonly id: string;
  readonly medium: LinkMedium;
  readonly from: string;
  readonly output: string;
  readonly to: string;
  readonly input: string;
}

/** Something in the world: a building, deposit, dropped pile, vehicle, loose object or the player. */
export interface SavedThing {
  readonly id: string;
  /** What it is, for filtering: a building or vehicle type, or the kind of entity. */
  readonly type: string;
  readonly name: string;
  readonly entity: EntityData;
  readonly position: WorldPosition | null;
  readonly status: string | null;
  readonly statusLabel: string;
  readonly holding: readonly ItemStack[];
}

/** Something worth a look. `ids` are the things involved, most relevant first. */
export interface Finding {
  readonly severity: 'problem' | 'note';
  readonly title: string;
  readonly detail: string;
  readonly ids: readonly string[];
}

/** A port and what is on the other side of it. */
export interface PortView {
  readonly port: string;
  readonly medium: 'items' | 'water';
  readonly direction: 'in' | 'out' | 'either';
  readonly target: string | null;
  readonly linked: boolean;
  readonly note: string;
}

export interface SavedFactory {
  readonly things: readonly SavedThing[];
  readonly byId: ReadonlyMap<string, SavedThing>;
  readonly links: readonly SavedLink[];
  readonly linksOf: ReadonlyMap<string, readonly SavedLink[]>;
  readonly unlinked: ReadonlyMap<string, readonly UnlinkedPorts[]>;
  readonly findings: readonly Finding[];
}

/** Two ports that face each other across a tile edge, with no saved connection between them. */
export interface UnlinkedPorts {
  readonly medium: 'items' | 'water';
  readonly from: string;
  readonly output: MaterialPort;
  readonly to: string;
  readonly input: MaterialPort;
  readonly reason: string;
}

const TRANSPORT_STATUS: Readonly<Record<string, string>> = {
  idle: 'Empty',
  moving: 'Moving',
  blocked: 'Blocked',
  disconnected: 'Leads nowhere',
  incompatible: 'Jammed',
};

const KIND_NAMES: Readonly<Record<string, string>> = {
  player: 'Player',
  deposit: 'Deposit',
  pile: 'Dropped items',
  body: 'Loose object',
  vehicle: 'Vehicle',
  building: 'Building',
};

const words = (id: string): string => {
  const text = id.replaceAll('-', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export const itemName = (id: string): string => ITEM_NAMES[id] ?? words(id);

/** A building this version knows how to place on the grid. */
export const mappedBuilding = ({ building }: EntityData): BuildingView | null =>
  building &&
  Object.hasOwn(MACHINERY_SPATIAL, building.buildingId) &&
  Number.isInteger(building.cell?.column) &&
  Number.isInteger(building.cell?.row) &&
  Number.isFinite(building.position?.y) &&
  [0, 1, 2, 3].includes(building.rotation)
    ? building
    : null;

function holding(entity: EntityData): ItemStack[] {
  const stacks: ItemStack[] = [];

  const add = (item: string, quantity: number) => {
    const found = stacks.find((stack) => stack.item === item);
    if (found) found.quantity += quantity;
    else stacks.push({ item, quantity });
  };

  for (const inventory of [
    entity.inventory,
    entity.machine?.input,
    entity.machine?.output,
    entity.vehicle?.cargo,
  ])
    for (const stack of inventory?.slots ?? []) if (stack) add(stack.item, stack.quantity);
  for (const unit of entity.transport?.units ?? []) add(unit.item, 1);
  if (entity.pile) add(entity.pile.item, entity.pile.quantity);
  if (entity.deposit) add(entity.deposit.kind, entity.deposit.quantity);
  return stacks;
}

function describe(entity: EntityData): SavedThing {
  const { building, vehicle, deposit, pile } = entity;
  const type = building?.buildingId ?? vehicle?.model ?? entity.kind;
  const name = deposit
    ? `${isResourceId(deposit.kind) ? RESOURCES[deposit.kind].name : words(deposit.kind)} deposit`
    : pile
      ? `Dropped ${itemName(pile.item).toLowerCase()}`
      : (KIND_NAMES[type] ?? itemName(type));
  const status = entity.machine?.status ?? entity.transport?.status ?? null;
  return {
    id: entity.id,
    type,
    name,
    entity,
    position: entity.transform?.position ?? building?.position ?? null,
    status,
    statusLabel: !status
      ? ''
      : entity.machine
        ? (MACHINE_STATUS[entity.machine.status] ?? words(status))
        : (TRANSPORT_STATUS[status] ?? words(status)),
    holding: holding(entity),
  };
}

function savedLinks({ resources }: InspectedSave): SavedLink[] {
  const links: SavedLink[] = [];
  for (const edge of resources.factory?.transport?.connections ?? [])
    links.push({ ...edge, medium: 'items' });
  for (const edge of resources.environment?.connections ?? [])
    links.push({ ...edge, medium: 'water' });
  for (const { id, from, fromPort, to, toPort } of resources.factory?.connections ?? [])
    links.push({ id, medium: 'power', from, output: fromPort, to, input: toPort });
  return links;
}

const opposite = ({ column, row }: GridCell): GridCell => ({ column: -column, row: -row });

const face = (cell: GridCell, direction: GridCell) => `${cellKey(cell)}:${cellKey(direction)}`;

const pair = (from: string, to: string) => JSON.stringify([from, to]);

interface Port {
  readonly entity: EntityData;
  readonly building: BuildingView;
  readonly port: MaterialPort;
  readonly input: boolean;
  readonly output: boolean;
  readonly cell: GridCell;
  readonly direction: GridCell;
  readonly height: number;
}

function portsOf(entity: EntityData, medium: 'items' | 'water'): Port[] {
  const building = mappedBuilding(entity);
  if (!building) return [];
  const { buildingId } = building;
  const { input, output } =
    medium === 'water'
      ? fluidPorts(buildingId, building.pipeTurn)
      : materialPorts(buildingId, entity.transport?.turn);
  // A belt also takes items from its sides, which the port list leaves out.
  const sides =
    medium === 'items' && buildingId === 'conveyor' && entity.transport?.turn === 'straight'
      ? (['left', 'right'] as const)
      : [];
  const inputs = [...input, ...sides];
  return [...new Set([...inputs, ...output])].flatMap((port) => {
    const place = buildingPort(building, port, medium === 'water' ? FLUID_PORT_HEIGHT : undefined);
    if (!place) return [];
    const { cell, direction, position } = place;
    return {
      entity,
      building,
      port,
      input: inputs.includes(port),
      output: output.includes(port),
      cell,
      direction,
      height: position.y,
    };
  });
}

/** Every pair of facing ports that could carry something, whatever the heights. */
function facingPairs(
  entities: readonly EntityData[],
  medium: 'items' | 'water',
): { source: Port; target: Port }[] {
  const ports = entities.flatMap((entity) => portsOf(entity, medium));
  const byFace = new Map(ports.map((port) => [face(port.cell, port.direction), port]));
  return ports.flatMap((source) => {
    const { cell, direction } = source;
    const target = byFace.get(
      face(
        { column: cell.column + direction.column, row: cell.row + direction.row },
        opposite(direction),
      ),
    );
    if (!target || !source.output || !target.input || source.entity.id === target.entity.id)
      return [];
    // Ports that work both ways would be found from each side.
    return source.input && target.output && source.entity.id > target.entity.id
      ? []
      : [{ source, target }];
  });
}

const metres = (value: number): string =>
  `${value < 0.01 ? value.toPrecision(1) : value.toFixed(2)} m`;

function unlinkedPorts(save: InspectedSave, links: readonly SavedLink[]): UnlinkedPorts[] {
  // Before version 4 the grid had larger cells, and its links were made by hand.
  if ((save.worldVersion ?? 0) < 4) return [];
  const { entities, resources } = save;
  // Without the part of the save that holds connections, everything would look unconnected.
  if (!resources.factory) return [];
  const buildings = entities.flatMap((entity) => mappedBuilding(entity) ?? []);
  const mapped = entities.filter((entity) => mappedBuilding(entity));
  const found: UnlinkedPorts[] = [];

  const check = (
    medium: 'items' | 'water',
    isLinked: (from: string, to: string) => boolean,
    belongs: (from: string, to: string) => boolean,
  ) => {
    for (const { source, target } of facingPairs(entities, medium)) {
      const from = source.entity.id;
      const to = target.entity.id;
      if (isLinked(from, to)) continue;
      const gap = Math.abs(source.height - target.height);
      found.push({
        medium,
        from,
        output: source.port,
        to,
        input: target.port,
        reason: belongs(from, to)
          ? 'This version of the game links these, so loading the save will connect them.'
          : medium === 'water' ||
              !materialEndpointsAlign(source.entity, source.port, target.entity, target.port)
            ? `Their heights differ by ${metres(gap)}, so the game does not link them.`
            : 'A belt only takes items from a belt at its side when another feeds it from behind and it leads somewhere.',
      });
    }
  };

  const items = new Set(
    links.filter(({ medium }) => medium === 'items').map(({ from, to }) => pair(from, to)),
  );
  const expected = new Set(automaticMaterialRoutes(mapped).map(({ from, to }) => pair(from, to)));
  check(
    'items',
    (from, to) => items.has(pair(from, to)),
    (from, to) => expected.has(pair(from, to)),
  );
  if (resources.environment?.automaticConnections) {
    const ends = (from: string, to: string) =>
      fluidPairKey({ from, output: 'front', to, input: 'back' });

    const water = new Set((resources.environment.connections ?? []).map(fluidPairKey));
    const routes = new Set(automaticFluidRoutes(buildings).map(fluidPairKey));
    check(
      'water',
      (from, to) => water.has(ends(from, to)),
      (from, to) => routes.has(ends(from, to)),
    );
  }
  return found;
}

/** Machine and belt states the player would want to know about, in the order they are listed. */
const NOTABLE = [
  'no-power',
  'blocked',
  'incompatible',
  'disconnected',
  'missing-input',
  'depleted',
  'needs-restoration',
  'restricted',
];

function findingsIn(
  save: InspectedSave,
  things: readonly SavedThing[],
  byId: ReadonlyMap<string, SavedThing>,
  links: readonly SavedLink[],
  unlinked: readonly UnlinkedPorts[],
): Finding[] {
  const findings: Finding[] = [];

  const name = (id: string) => byId.get(id)?.name ?? 'something missing';

  for (const { from, output, to, input, reason } of unlinked)
    findings.push({
      severity: 'problem',
      title: `${name(from)} faces ${name(to)}, but they are not connected`,
      detail: `${words(output)} output of ${from} to ${input} input of ${to}. ${reason}`,
      ids: [from, to],
    });
  for (const link of links) {
    const missing = [link.from, link.to].filter((id) => !byId.has(id));
    if (missing.length)
      findings.push({
        severity: 'problem',
        title: `A saved ${link.medium} connection leads to something that is not in the save`,
        detail: `${link.id} joins ${link.from} to ${link.to}; ${missing.join(' and ')} is missing.`,
        ids: [link.from, link.to].filter((id) => byId.has(id)),
      });
  }
  if (things.length !== byId.size) {
    const seen = new Set<string>();
    const repeated = things.filter(({ id }) => seen.size === seen.add(id).size);
    findings.push({
      severity: 'problem',
      title: 'Some things share an ID',
      detail: [...new Set(repeated.map(({ id }) => id))].slice(0, 10).join(', '),
      ids: repeated.map(({ id }) => id),
    });
  }
  const { nextEntityId } = save.resources;
  for (const { id, entity } of things) {
    const deposit = entity.machine?.deposit;
    if (deposit && !byId.has(deposit))
      findings.push({
        severity: 'problem',
        title: `${name(id)} works a deposit that is not in the save`,
        detail: `${id} refers to ${deposit}.`,
        ids: [id],
      });
    // The map's author names deposits and loose objects; the game numbers what it makes itself.
    const made = entity.building ?? entity.pile ?? entity.vehicle;
    const number = Number(/-(\d+)$/.exec(id)?.[1] ?? -1);
    if (made && nextEntityId !== undefined && number >= nextEntityId)
      findings.push({
        severity: 'problem',
        title: `${name(id)} has an ID the game has not given out yet`,
        detail: `${id} is at or above the next ID, ${nextEntityId}, so a new building could repeat it.`,
        ids: [id],
      });
  }
  const groups = new Map<string, SavedThing[]>();
  for (const thing of things) {
    if (!thing.status || !NOTABLE.includes(thing.status)) continue;
    const key = `${NOTABLE.indexOf(thing.status)} ${thing.type}`;
    const group = groups.get(key);
    if (group) group.push(thing);
    else groups.set(key, [thing]);
  }
  for (const [, group] of [...groups].sort(([a], [b]) => (a < b ? -1 : 1)))
    findings.push({
      severity: 'note',
      title: `${group[0].name}: ${group[0].statusLabel.toLowerCase()}`,
      detail: group.length === 1 ? group[0].id : `${group.length.toLocaleString('en')} of them.`,
      ids: group.map(({ id }) => id),
    });
  return findings;
}

function grouped<T>(values: readonly T[], idsOf: (value: T) => readonly string[]) {
  const groups = new Map<string, T[]>();
  for (const value of values)
    for (const id of new Set(idsOf(value))) {
      const group = groups.get(id);
      if (group) group.push(value);
      else groups.set(id, [value]);
    }
  return groups;
}

/** Work out what is in the save's world. A damaged world gives whatever can still be read. */
export function readFactory(save: InspectedSave): SavedFactory {
  const findings: Finding[] = [];

  const attempt = <T>(task: string, fallback: T, work: () => T): T => {
    try {
      return work();
    } catch (error) {
      findings.push({
        severity: 'problem',
        title: `This page could not ${task}`,
        detail: messageOf(error),
        ids: [],
      });
      return fallback;
    }
  };

  const things = save.entities.map((entity) =>
    attempt(`read all of ${entity.id}`, plainThing(entity), () => describe(entity)),
  );
  const byId = new Map(things.map((thing) => [thing.id, thing]));
  const links = attempt('read the saved connections', [], () => savedLinks(save));
  const unlinked = attempt('compare the connections with the layout', [], () =>
    unlinkedPorts(save, links),
  );
  findings.push(
    ...attempt('check the world', [], () => findingsIn(save, things, byId, links, unlinked)),
  );
  return {
    things,
    byId,
    links,
    linksOf: grouped(links, ({ from, to }) => [from, to]),
    unlinked: grouped(unlinked, ({ from, to }) => [from, to]),
    findings,
  };
}

const plainThing = (entity: EntityData): SavedThing => ({
  id: entity.id,
  type: entity.kind,
  name: KIND_NAMES[entity.kind] ?? words(entity.kind),
  entity,
  position: null,
  status: null,
  statusLabel: '',
  holding: [],
});

/** One building's ports in a fixed order, each with what the save connects it to. */
export function portViews(factory: SavedFactory, thing: SavedThing): PortView[] {
  const links = factory.linksOf.get(thing.id) ?? [];
  const unlinked = factory.unlinked.get(thing.id) ?? [];
  return (['items', 'water'] as const).flatMap((medium) =>
    portsOf(thing.entity, medium).flatMap(({ port, input, output }): PortView[] => {
      const at = (link: { from: string; output: string; to: string; input: string }) =>
        (link.from === thing.id && link.output === port) ||
        (link.to === thing.id && link.input === port);

      const direction = input && output ? 'either' : input ? 'in' : 'out';
      const found = links.filter((link) => link.medium === medium && at(link));
      if (found.length)
        return found.map(({ from, to }) => ({
          port,
          medium,
          direction,
          target: from === thing.id ? to : from,
          linked: true,
          note: '',
        }));
      const near = unlinked.find((link) => link.medium === medium && at(link));
      if (near)
        return [
          {
            port,
            medium,
            direction,
            target: near.from === thing.id ? near.to : near.from,
            linked: false,
            note: near.reason,
          },
        ];
      return [{ port, medium, direction, target: null, linked: false, note: '' }];
    }),
  );
}
