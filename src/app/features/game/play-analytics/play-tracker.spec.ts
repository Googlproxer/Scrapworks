import { createPreviewFixture } from '@app/features/ui-preview/ui-preview.fixtures';
import type { WorldView } from '@contracts/world';
import type { Milestone } from '../../../shared/analytics/analytics-events';
import { MILESTONE_RULES } from './milestones';
import { PlayTracker, type PlayProgress } from './play-tracker';

const opening = createPreviewFixture('opening').world;
const workshop = createPreviewFixture('workshop').world;

/** The same world after some active minutes. */
function at(world: WorldView, minutes: number): WorldView {
  return { ...world, tick: (minutes * 60) / world.stepSeconds };
}

describe('PlayTracker', () => {
  let sent: [string, Record<string, unknown>][];

  const details = () => ({ guideStep: 'Build an extractor', framesPerSecond: 59.6 });

  beforeEach(() => (sent = []));

  function track(world: WorldView, saved: PlayProgress | null = null): PlayTracker {
    return new PlayTracker(world, saved, (event, properties) =>
      sent.push([event, { ...properties }]),
    );
  }

  const milestones = () =>
    sent.filter(([event]) => event === 'milestone_reached').map(([, value]) => value);

  it('sends a milestone once, with the active minutes since the one before', () => {
    const tracker = track(opening);
    expect(tracker.observe(opening, details)).toBe(false);
    const scrap = { ...opening, opening: { ...opening.opening!, extracted: { scrap: 1 } } };
    expect(tracker.observe(at(scrap, 1.5), details)).toBe(true);
    expect(tracker.observe(at(scrap, 2), details)).toBe(false);
    tracker.observe(at({ ...scrap, productionTotals: { prybar: 1 } }, 4), details);
    expect(milestones()).toEqual([
      { milestone: 'first_scrap', minutes_since_last: 1.5 },
      { milestone: 'prybar_made', minutes_since_last: 2.5 },
    ]);
    expect(tracker.lastMilestone).toBe('prybar_made');
  });

  it('does not repeat a remembered milestone after an older save is loaded', () => {
    const first = track(opening);
    first.observe(at(workshop, 12), details);
    const saved = first.progress;
    expect(saved.reached).toContain('minifab_made');
    sent = [];
    track(at(opening, 3), saved).observe(at(workshop, 13), details);
    expect(milestones()).toEqual([]);
  });

  it('stays silent about steps from before sharing was allowed', () => {
    const late = at(workshop, 40);
    const tracker = track(late);
    tracker.observe(late, details);
    expect(sent).toEqual([]);
    tracker.observe(
      at({ ...workshop, research: [...workshop.research, 'water-treatment'] }, 41),
      details,
    );
    expect(milestones()).toEqual([{ milestone: 'water_researched', minutes_since_last: null }]);
  });

  it.each([
    ['heated-greenhouse', 'heated_greenhouse_researched', 'heated_greenhouse_running'],
    ['glasshouse', 'glasshouse_researched', 'glasshouse_running'],
  ] as const)('marks the step to the %s', (better, researchStep, runningStep) => {
    const { [researchStep]: researched, [runningStep]: running } = MILESTONE_RULES;
    const factory = workshop.factory!;
    const [building] = workshop.buildings;

    const restoring = (buildingId: 'greenhouse' | typeof better, restorationRate: number) => ({
      ...workshop,
      buildings: [{ ...building, buildingId }],
      factory: { ...factory, environment: { ...factory.environment!, restorationRate } },
    });

    expect(researched(workshop)).toBe(false);
    expect(researched({ ...workshop, research: [better] })).toBe(true);
    expect(running(restoring('greenhouse', 70))).toBe(false);
    expect(running(restoring(better, 0))).toBe(false);
    expect(running(restoring(better, 160))).toBe(true);
  });

  it('marks the first depot and the first deep extractor', () => {
    const { depot_storage_placed: depot, deep_extractor_placed: extractor } = MILESTONE_RULES;
    const [building] = workshop.buildings;

    const placed = (buildingId: 'depot-storage' | 'deep-extractor') => ({
      ...workshop,
      buildings: [...workshop.buildings, { ...building, buildingId }],
    });

    expect([depot(workshop), extractor(workshop)]).toEqual([false, false]);
    expect(depot(placed('depot-storage'))).toBe(true);
    expect(extractor(placed('deep-extractor'))).toBe(true);
  });

  it('marks the first canister made and the first one filled', () => {
    const { canister_made: made, canister_filled: filled } = MILESTONE_RULES;
    const { inventory, productionTotals } = workshop;

    expect([made(workshop), filled(workshop)]).toEqual([false, false]);
    expect(made({ ...workshop, productionTotals: { ...productionTotals, canister: 1 } })).toBe(
      true,
    );
    expect(filled({ ...workshop, inventory: { ...inventory, 'water-canister': 1 } })).toBe(true);
  });

  it('marks the steps towards the first Ecology kit and pane of glass', () => {
    const { nursery_placed: placed, ...rules } = MILESTONE_RULES;
    const { buildings, productionTotals } = workshop;
    const [building] = buildings;

    expect(placed(workshop)).toBe(false);
    expect(placed({ ...workshop, buildings: [{ ...building, buildingId: 'nursery' }] })).toBe(true);
    for (const [step, item] of [
      ['ceramic_made', 'ceramic'],
      ['seedling_tray_made', 'seedling-tray'],
      ['ecology_kit_made', 'ecology-kit'],
      ['glass_made', 'glass'],
    ] as const) {
      expect(rules[step](workshop), step).toBe(false);
      const totals = { ...productionTotals, [item]: 1 };
      expect(rules[step]({ ...workshop, productionTotals: totals }), step).toBe(true);
    }
  });

  it('describes the game every five active minutes', () => {
    const saved: PlayProgress = {
      reached: Object.keys(MILESTONE_RULES) as Milestone[],
      last: 'recycler_running',
      lastMinutes: 6,
    };
    const tracker = track(at(workshop, 8), saved);
    tracker.observe(at(workshop, 9.9), details);
    expect(sent).toEqual([]);
    tracker.observe(at(workshop, 10), details);
    tracker.observe(at(workshop, 10.1), details);
    expect(sent).toEqual([
      [
        'play_checkpoint',
        {
          guide_step: 'Build an extractor',
          last_milestone: 'recycler_running',
          minutes_since_milestone: 4,
          buildings: workshop.buildings.length,
          land_health: Math.round(workshop.factory!.environment!.average * 100) / 100,
          frames_per_second: 60,
        },
      ],
    ]);
  });

  it('remembers whether research came from the field, a laboratory or both', () => {
    const working = (field: boolean, lab: boolean): WorldView => ({
      ...opening,
      opening: {
        ...opening.opening!,
        observations: {
          resumed: false,
          usedPrybar: false,
          completedMiniFabRequest: false,
          researchWork: { technology: 'storage', field, lab },
        },
      },
    });

    const tracker = track(opening);
    expect(tracker.researchSource('storage')).toBe('unknown');
    tracker.observe(working(true, false), details);
    expect(tracker.researchSource('storage')).toBe('field');
    tracker.observe(working(false, true), details);
    expect(tracker.researchSource('storage')).toBe('both');
    expect(milestones()).toEqual([{ milestone: 'lab_running', minutes_since_last: 0 }]);
  });
});
