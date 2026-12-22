import type { MachineAlertStatus } from '@contracts/factory';
import type { WorldView } from '@contracts/world';
import { MACHINE_STATUS } from '../field-kit/machine-advice';

/**
 * Something in the factory that has stopped and needs the player: a machine alert, or a
 * conveyor or sorter holding an item that nothing downstream accepts.
 */
export type FactoryProblemStatus = MachineAlertStatus | 'incompatible';

export interface FactoryProblem {
  readonly id: string;
  readonly buildingId: string;
  readonly status: FactoryProblemStatus;
}

export const PROBLEM_REASONS: Readonly<Record<FactoryProblemStatus, string>> = {
  'missing-input': MACHINE_STATUS['missing-input'],
  'no-power': MACHINE_STATUS['no-power'],
  blocked: MACHINE_STATUS.blocked,
  depleted: MACHINE_STATUS.depleted,
  'needs-restoration': MACHINE_STATUS['needs-restoration'],
  restricted: MACHINE_STATUS.restricted,
  incompatible: 'Jammed',
};

/**
 * Current problems from the simulation's machine and transport status, sorted by ID.
 * Blocked belts follow a full or stopped machine, which raises its own alert, and a belt
 * with no outgoing connection can be a deliberate pick-up point, so neither counts here.
 */
export function factoryProblems(world: WorldView | null | undefined): FactoryProblem[] {
  const factory = world?.factory;
  if (!factory) return [];
  const problems: FactoryProblem[] = (factory.alerts ?? []).map(({ id, buildingId, status }) => ({
    id,
    buildingId,
    status,
  }));
  const segments = factory.transport?.segments ?? [];
  if (segments.some((segment) => segment.status === 'incompatible')) {
    const kinds = new Map(world.buildings.map((building) => [building.id, building.buildingId]));
    for (const segment of segments)
      if (segment.status === 'incompatible')
        problems.push({
          id: segment.id,
          buildingId: kinds.get(segment.id) ?? 'conveyor',
          status: 'incompatible',
        });
  }
  return problems.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Drops a jammed conveyor when the machine or sorter it feeds is already listed, so one
 * stoppage reads as one problem. Pass settled problems: hiding a belt behind an alert that has
 * not settled yet would leave the stoppage unreported.
 */
export function withoutRepeatedJams(
  problems: readonly FactoryProblem[],
  world: WorldView | null | undefined,
): readonly FactoryProblem[] {
  const listed = new Set(problems.map((problem) => problem.id));
  const repeated = new Set(
    world?.factory?.transport?.connections
      .filter((connection) => listed.has(connection.to))
      .map((connection) => connection.from),
  );
  return problems.filter(
    (problem) =>
      problem.status !== 'incompatible' ||
      problem.buildingId !== 'conveyor' ||
      !repeated.has(problem.id),
  );
}
