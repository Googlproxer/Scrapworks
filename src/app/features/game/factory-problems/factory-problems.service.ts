import { computed, effect, inject, linkedSignal, Service, untracked } from '@angular/core';
import { GameRuntimeService } from '../game-runtime.service';
import {
  factoryProblems,
  PROBLEM_REASONS,
  withoutRepeatedJams,
  type FactoryProblem,
} from './factory-problems';
import { NO_PROBLEMS, settleProblems, type SettledProblems } from './settled-problems';

export interface ProblemRow extends FactoryProblem {
  readonly reason: string;
  /** Whole metres to the nearest cell of the building, or null when unknown. */
  readonly distance: number | null;
  /** The camera shows the building, so it can be inspected from here. */
  readonly onScreen: boolean;
  readonly located: boolean;
}

/** A power cut can stop thousands of machines. The nearest few are enough to act on. */
const MAX_ROWS = 50;

/**
 * One shared view of what has stopped in the factory, read by the HUD alert count, its
 * problems list and the Field Kit's Factory tab. Provided beside the game runtime.
 */
@Service({ autoProvided: false })
export class FactoryProblemsService {
  private readonly runtime = inject(GameRuntimeService);

  private readonly tracked = linkedSignal<
    ReturnType<GameRuntimeService['world']>,
    SettledProblems<FactoryProblem>
  >({
    source: () => this.runtime.world(),
    computation: (world, previous) =>
      world?.factory
        ? settleProblems(previous?.value ?? NO_PROBLEMS, factoryProblems(world), world.tick)
        : NO_PROBLEMS,
  });

  private readonly problems = computed(() =>
    withoutRepeatedJams(this.tracked().settled, this.runtime.world()),
  );

  public readonly count = computed(() => this.problems().length);

  /** Settled problems, nearest first; ties keep ID order so rows do not swap places. */
  public readonly rows = computed<ProblemRow[]>(() => {
    const located = this.runtime.locatedMachine();
    return this.problems()
      .map((problem) => {
        const metres = this.runtime.machineDistance(problem.id);
        return { ...problem, distance: metres === null ? null : Math.round(metres) };
      })
      .sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity))
      .slice(0, MAX_ROWS)
      .map((problem) => ({
        ...problem,
        reason: PROBLEM_REASONS[problem.status],
        onScreen: this.runtime.machineOnScreen(problem.id),
        located: problem.id === located,
      }));
  });

  /** Problems further away than the listed ones. */
  public readonly unlisted = computed(() => this.count() - this.rows().length);

  public constructor() {
    effect(() => {
      const located = this.runtime.locatedMachine();
      if (!located) return;
      // A problem that resolves while the player is on the way needs no beacon.
      const current = factoryProblems(this.runtime.world());
      if (!current.some((problem) => problem.id === located))
        untracked(() => this.runtime.locateMachine(null));
    });
  }

  /** Mark the building in the world and return the player to it; again to clear. */
  public locate(id: string): void {
    this.runtime.requestWorkExit(() => {
      if (this.runtime.fieldKitOpen()) this.runtime.toggleFieldKit();
      this.runtime.locateMachine(id);
    });
  }

  public inspect(id: string): void {
    this.runtime.requestWorkExit(() => {
      if (this.runtime.fieldKitOpen()) this.runtime.toggleFieldKit();
      this.runtime.openMachineInspection(id);
    });
  }
}
