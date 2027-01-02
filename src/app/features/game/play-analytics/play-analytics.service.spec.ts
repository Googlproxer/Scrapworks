import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { createPreviewFixture } from '@app/features/ui-preview/ui-preview.fixtures';
import type { SessionEvent } from '@contracts/session-event';
import type { WorldView } from '@contracts/world';
import { Subject } from 'rxjs';
import type { GameDescription } from '../../../shared/analytics/analytics-events';
import {
  AnalyticsService,
  type AnalyticsConsent,
} from '../../../shared/analytics/analytics.service';
import { GameRuntimeService } from '../game-runtime.service';
import { PlayAnalyticsService } from './play-analytics.service';

const opening = createPreviewFixture('opening').world;
const workshop = createPreviewFixture('workshop').world;

function at(world: WorldView, minutes: number): WorldView {
  return { ...world, tick: (minutes * 60) / world.stepSeconds };
}

describe('PlayAnalyticsService', () => {
  const consent = signal<AnalyticsConsent>('unanswered');
  const world = signal<WorldView | null>(null);
  const runId = signal<string | null>(null);
  const scene = signal('MainMenu');
  const ready = signal(false);
  const preparingSave = signal(false);
  let events: Subject<Pick<SessionEvent, 'event'>>;
  let capture: ReturnType<typeof vi.fn>;
  let describeGame: (() => GameDescription | null) | undefined;
  let kept: Map<string, unknown>;
  const runtime = { frameCount: 0 };

  beforeEach(() => {
    vi.useFakeTimers();
    consent.set('unanswered');
    world.set(null);
    runId.set(null);
    scene.set('MainMenu');
    ready.set(false);
    preparingSave.set(false);
    events = new Subject();
    capture = vi.fn();
    kept = new Map();
    runtime.frameCount = 0;
    start();
  });

  afterEach(() => vi.useRealTimers());

  function start(): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        PlayAnalyticsService,
        {
          provide: AnalyticsService,
          useValue: {
            available: true,
            consent,
            capture,
            describeGame: (describe: () => GameDescription | null) => {
              describeGame = describe;
              return () => (describeGame = undefined);
            },
            recall: async (name: string) => kept.get(name),
            remember: async (name: string, update: (value: unknown) => unknown) =>
              void kept.set(name, update(kept.get(name))),
          },
        },
        {
          provide: GameRuntimeService,
          useValue: Object.assign(runtime, {
            world,
            runId,
            preparingSave,
            events$: events,
            isReady: ready,
            currentSceneKey: scene,
            graphicsCard: () => 'Card',
            depositDistance: () => 1,
          }),
        },
      ],
    });
    TestBed.inject(PlayAnalyticsService);
  }

  const sent = (name: string) =>
    capture.mock.calls.filter(([event]) => event === name).map(([, properties]) => properties);

  function play(id: string, view: WorldView): void {
    scene.set('Game');
    ready.set(true);
    runId.set(id);
    world.set(view);
  }

  it('reports the menu once, after the player agrees', async () => {
    ready.set(true);
    TestBed.tick();
    expect(capture).not.toHaveBeenCalled();
    consent.set('allowed');
    TestBed.tick();
    ready.set(false);
    TestBed.tick();
    ready.set(true);
    TestBed.tick();
    expect(sent('menu_opened')).toEqual([{ load_seconds: expect.any(Number) }]);
  });

  it('follows each playthrough and remembers it across visits', async () => {
    consent.set('allowed');
    play('first', opening);
    await vi.advanceTimersByTimeAsync(1000);
    world.set(at(workshop, 3));
    await vi.advanceTimersByTimeAsync(1000);
    const reached = sent('milestone_reached').map(({ milestone }) => milestone);
    expect(reached).toContain('minifab_made');
    expect(new Set(reached).size).toBe(reached.length);
    expect(describeGame!()).toMatchObject({
      context: { playthrough_id: 'first', active_minutes: 3, map: workshop.worldId },
      faultDetails: {
        last_milestone: reached.at(-1),
        buildings: workshop.buildings.length,
        graphics_card: 'Card',
      },
    });

    capture.mockClear();
    start();
    await vi.advanceTimersByTimeAsync(3000);
    expect(sent('milestone_reached')).toEqual([]);

    // The next game's world appears before its ID does.
    preparingSave.set(true);
    world.set(at(opening, 0));
    await vi.advanceTimersByTimeAsync(1000);
    preparingSave.set(false);
    play('second', opening);
    await vi.advanceTimersByTimeAsync(1000);
    world.set(at(workshop, 1));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent('milestone_reached').map(({ milestone }) => milestone)).toEqual(reached);
  });

  it('records nothing about a game played without sharing', async () => {
    consent.set('declined');
    play('private', opening);
    await vi.advanceTimersByTimeAsync(1000);
    world.set(at(workshop, 30));
    await vi.advanceTimersByTimeAsync(2000);
    expect(kept.size).toBe(0);
    consent.set('allowed');
    await vi.advanceTimersByTimeAsync(3000);
    expect(capture).not.toHaveBeenCalled();
  });

  it('measures the frame rate only while the game advances', async () => {
    consent.set('allowed');
    play('run', at(opening, 4));
    await vi.advanceTimersByTimeAsync(1000);
    for (let second = 1; second <= 4; second++) {
      runtime.frameCount += 50;
      world.set(at(opening, 4 + second / 60));
      await vi.advanceTimersByTimeAsync(1000);
    }
    await vi.advanceTimersByTimeAsync(10_000);
    runtime.frameCount += 50;
    world.set(at(opening, 5));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent('play_checkpoint')).toEqual([
      expect.objectContaining({ frames_per_second: 50, guide_step: expect.any(String) }),
    ]);
  });

  it('says who worked on finished research', async () => {
    consent.set('allowed');
    play('run', {
      ...opening,
      opening: {
        ...opening.opening!,
        observations: {
          resumed: false,
          usedPrybar: false,
          completedMiniFabRequest: false,
          researchWork: { technology: 'storage', field: false, lab: true },
        },
      },
    });
    await vi.advanceTimersByTimeAsync(2000);
    events.next({ event: { kind: 'research-completed', technology: 'storage' } });
    expect(sent('research_completed')).toEqual([{ technology: 'storage', source: 'laboratory' }]);
  });
});
