import { effect, inject, Service, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import type { WorldView } from '@contracts/world';
import { interval } from 'rxjs';
import { AnalyticsService } from '../../../shared/analytics/analytics.service';
import type { GameDescription } from '../../../shared/analytics/analytics-events';
import { guideStep } from '../field-kit/opening-guide';
import { GameRuntimeService } from '../game-runtime.service';
import { activeMinutes, PlayTracker, type PlayProgress } from './play-tracker';

const PROGRESS = 'progress';
/** Enough for every playthrough somebody still has saves of, without growing for ever. */
const REMEMBERED_PLAYTHROUGHS = 20;

type StoredProgress = readonly (PlayProgress & { readonly playthrough: string })[];

/**
 * Turns the open game into analytics events. It only reads the published world, so new events
 * need no change to the simulation. Provided beside the game runtime.
 */
@Service({ autoProvided: false })
export class PlayAnalyticsService {
  private readonly analytics = inject(AnalyticsService);
  private readonly runtime = inject(GameRuntimeService);
  private readonly menuSeconds = signal<number | null>(null);
  private playthrough: string | null = null;
  private tracker?: PlayTracker;
  private frames = { count: 0, seconds: 0 };
  private previous?: { readonly tick: number; readonly frames: number; readonly time: number };

  public constructor() {
    if (!this.analytics.available) return;
    this.reportMenu();
    this.runtime.events$.pipe(takeUntilDestroyed()).subscribe(({ event }) => {
      if (event.kind === 'research-completed')
        this.analytics.capture('research_completed', {
          technology: event.technology,
          source: this.tracker?.researchSource(event.technology) ?? 'unknown',
        });
    });
    const stopDescribing = this.analytics.describeGame(() => this.describe());
    interval(1000)
      .pipe(takeUntilDestroyed())
      .subscribe({ next: () => this.observe(), complete: stopDescribing });
  }

  /** The menu usually opens before the player has answered, so the event waits for the answer. */
  private reportMenu(): void {
    const opened = effect(() => {
      if (!this.runtime.isReady() || this.runtime.currentSceneKey() !== 'MainMenu') return;
      this.menuSeconds.set(Math.round(performance.now() / 100) / 10);
      opened.destroy();
    });
    const reported = effect(() => {
      const seconds = this.menuSeconds();
      if (seconds === null || this.analytics.consent() !== 'allowed') return;
      untracked(() => this.analytics.capture('menu_opened', { load_seconds: seconds }));
      reported.destroy();
    });
  }

  private observe(): void {
    const world = this.runtime.world();
    const playthrough = this.runtime.runId();
    if (this.analytics.consent() !== 'allowed' || !world || !playthrough) {
      this.playthrough = null;
      this.tracker = undefined;
      this.previous = undefined;
      return;
    }
    // While another save is prepared, its world is shown under the old playthrough's ID.
    if (this.runtime.preparingSave() || !this.runtime.isReady()) return;
    if (this.playthrough !== playthrough) {
      this.playthrough = playthrough;
      this.tracker = undefined;
      this.frames = { count: 0, seconds: 0 };
      this.previous = undefined;
      void this.follow(playthrough);
    }
    this.measureFrames(world);
    if (!this.tracker) return;
    const changed = this.tracker.observe(world, () => {
      const { count, seconds } = this.frames;
      this.frames = { count: 0, seconds: 0 };
      return {
        guideStep: guideStep(world, (deposit) => this.runtime.depositDistance(deposit)).title,
        framesPerSecond: seconds > 0 ? count / seconds : null,
      };
    });
    if (changed) void this.store(playthrough, this.tracker.progress);
  }

  private async follow(playthrough: string): Promise<void> {
    const stored = await this.analytics.recall<StoredProgress>(PROGRESS);
    const world = untracked(this.runtime.world);
    if (this.playthrough !== playthrough || !world) return;
    this.tracker = new PlayTracker(
      world,
      stored?.find((entry) => entry.playthrough === playthrough) ?? null,
      (event, properties) => this.analytics.capture(event, properties),
    );
  }

  private async store(playthrough: string, progress: PlayProgress): Promise<void> {
    await this.analytics.remember<StoredProgress>(PROGRESS, (stored) =>
      [
        { playthrough, ...progress },
        ...(stored ?? []).filter((entry) => entry.playthrough !== playthrough),
      ].slice(0, REMEMBERED_PLAYTHROUGHS),
    );
  }

  /** Counts frames only while the game advances, so pauses and hidden tabs do not lower the rate. */
  private measureFrames(world: WorldView): void {
    const now = { tick: world.tick, frames: this.runtime.frameCount, time: performance.now() };
    const seconds = this.previous ? (now.time - this.previous.time) / 1000 : 0;
    // Browsers slow this timer down in the background, where no frames are drawn either.
    if (this.previous && now.tick > this.previous.tick && seconds < 2) {
      this.frames.count += now.frames - this.previous.frames;
      this.frames.seconds += seconds;
    }
    this.previous = now;
  }

  private describe(): GameDescription {
    const world = untracked(this.runtime.world);
    return {
      context: {
        playthrough_id: untracked(this.runtime.runId),
        active_minutes: world ? activeMinutes(world) : null,
        map: world?.worldId ?? null,
        content_version: world?.opening?.contentVersion ?? null,
      },
      faultDetails: {
        last_milestone: this.tracker?.lastMilestone ?? null,
        buildings: world?.buildings.length ?? null,
        graphics_card: this.runtime.graphicsCard(),
      },
    };
  }
}
