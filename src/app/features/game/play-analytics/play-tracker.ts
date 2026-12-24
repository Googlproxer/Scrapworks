import type { WorldView } from '@contracts/world';
import type {
  AnalyticsEvents,
  Milestone,
  ResearchSource,
} from '../../../shared/analytics/analytics-events';
import { MILESTONE_RULES } from './milestones';

export const CHECKPOINT_MINUTES = 5;

/** A playthrough first seen later than this was begun before the player agreed to share. */
const NEW_PLAYTHROUGH_MINUTES = 1;

/** What is remembered between visits, so that no milestone is sent twice. */
export interface PlayProgress {
  readonly reached: readonly Milestone[];
  readonly last: Milestone | null;
  /** Active minutes at the last milestone, or null when it was not seen happening. */
  readonly lastMinutes: number | null;
}

export type SendPlayEvent = <K extends 'milestone_reached' | 'play_checkpoint'>(
  event: K,
  properties: AnalyticsEvents[K],
) => void;

/** Follows one playthrough and reports each step the first time it is seen. */
export class PlayTracker {
  private readonly reached: Set<Milestone>;
  private last: Milestone | null;
  private lastMinutes: number | null;
  private checkpoint: number;
  private readonly research = new Map<string, { field: boolean; lab: boolean }>();

  public constructor(
    world: WorldView,
    saved: PlayProgress | null,
    private readonly send: SendPlayEvent,
  ) {
    const minutes = activeMinutes(world);
    // Without a record there is no telling when an older playthrough's steps happened.
    const missed = !saved && minutes > NEW_PLAYTHROUGH_MINUTES;
    this.reached = new Set(saved?.reached ?? (missed ? newMilestones(world, new Set()) : []));
    this.last = saved?.last ?? null;
    this.lastMinutes = saved ? saved.lastMinutes : missed ? null : 0;
    this.checkpoint = Math.floor(minutes / CHECKPOINT_MINUTES);
  }

  public get lastMilestone(): Milestone | null {
    return this.last;
  }

  public get progress(): PlayProgress {
    return { reached: [...this.reached], last: this.last, lastMinutes: this.lastMinutes };
  }

  /** Returns whether `progress` changed. */
  public observe(
    world: WorldView,
    details: () => { readonly guideStep: string; readonly framesPerSecond: number | null },
  ): boolean {
    const minutes = activeMinutes(world);
    const work = world.opening?.observations?.researchWork;
    if (work) {
      const seen = this.research.get(work.technology);
      this.research.set(work.technology, {
        field: work.field || !!seen?.field,
        lab: work.lab || !!seen?.lab,
      });
    }

    const found = newMilestones(world, this.reached);
    for (const milestone of found) {
      this.send('milestone_reached', {
        milestone,
        minutes_since_last: this.minutesSinceLast(minutes),
      });
      this.reached.add(milestone);
      this.last = milestone;
      this.lastMinutes = minutes;
    }

    // Loading an earlier save of the same playthrough moves the checkpoint back with it.
    const checkpoint = Math.floor(minutes / CHECKPOINT_MINUTES);
    if (checkpoint > this.checkpoint) {
      const { guideStep, framesPerSecond } = details();
      const health = world.factory?.environment?.average;
      this.send('play_checkpoint', {
        guide_step: guideStep,
        last_milestone: this.last,
        minutes_since_milestone: this.minutesSinceLast(minutes),
        buildings: world.buildings.length,
        land_health: health === undefined ? null : round(health, 100),
        frames_per_second: framesPerSecond === null ? null : Math.round(framesPerSecond),
      });
    }
    this.checkpoint = checkpoint;
    return found.length > 0;
  }

  /** Who worked on a technology, as far as this visit has seen. */
  public researchSource(technology: string): ResearchSource {
    const seen = this.research.get(technology);
    if (!seen) return 'unknown';
    return seen.field && seen.lab ? 'both' : seen.lab ? 'laboratory' : 'field';
  }

  private minutesSinceLast(minutes: number): number | null {
    return this.lastMinutes === null ? null : round(Math.max(0, minutes - this.lastMinutes), 10);
  }
}

export function activeMinutes(world: WorldView): number {
  return round((world.tick * world.stepSeconds) / 60, 10);
}

function newMilestones(world: WorldView, reached: ReadonlySet<Milestone>): Milestone[] {
  return (Object.keys(MILESTONE_RULES) as Milestone[]).filter(
    (milestone) => !reached.has(milestone) && MILESTONE_RULES[milestone](world),
  );
}

function round(value: number, steps: number): number {
  return Math.round(value * steps) / steps;
}
