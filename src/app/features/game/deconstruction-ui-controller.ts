import { signal } from '@angular/core';
import type { Observable, Subscription } from 'rxjs';
import type { DeconstructionFeedback } from '@contracts/game-client';
import type { FactoryCommand } from '@contracts/factory';
import type { CommandSubmission, SessionEvent } from '@contracts/session-event';
import type { WorldView } from '@contracts/world';

interface DeconstructionUiPorts {
  world(): WorldView | null;
  events$: Observable<SessionEvent>;
  submit(command: FactoryCommand): CommandSubmission;
  message(text: string): void;
  setUiFocused(value: boolean): void;
  focusViewport(): void;
}

/** A building that the simulation refused to remove until the player confirms. */
export interface DeconstructionWarning {
  readonly target: string;
  readonly buildingId: string;
}

/**
 * Deconstruct mode's application side: it removes the clicked building and, when the simulation
 * reports that the machine is working, holds the removal behind a warning the player answers.
 */
export class DeconstructionUiController {
  private readonly feedbackValue = signal<DeconstructionFeedback | null>(null);
  private readonly warningValue = signal<DeconstructionWarning | null>(null);
  public readonly feedback = this.feedbackValue.asReadonly();
  public readonly warning = this.warningValue.asReadonly();
  private pending: {
    readonly sequence: number;
    readonly generation: number;
    readonly target: string;
    readonly confirmed: boolean;
  } | null = null;
  private readonly subscription: Subscription;

  public constructor(private readonly ports: DeconstructionUiPorts) {
    this.subscription = ports.events$.subscribe((event) => this.handle(event));
  }

  public setFeedback(feedback: DeconstructionFeedback | null): void {
    this.feedbackValue.set(feedback);
  }

  /** Deconstruct mode clicked a building; one removal is in flight at a time. */
  public remove(target: string): void {
    if (this.pending || this.warningValue()) return;
    this.submit(target, false);
  }

  /** Answer the warning: remove the working machine, or keep it. */
  public resolve(remove: boolean): void {
    const warning = this.warningValue();
    if (!warning) return;
    this.warningValue.set(null);
    this.ports.focusViewport();
    if (remove) this.submit(warning.target, true);
  }

  public reset(): void {
    this.pending = null;
    this.warningValue.set(null);
    this.feedbackValue.set(null);
  }

  public dispose(): void {
    this.subscription.unsubscribe();
  }

  private submit(target: string, confirmed: boolean): void {
    const submitted = this.ports.submit({
      type: 'factory-dismantle',
      target,
      ...(confirmed ? { confirmed } : {}),
    });
    this.pending =
      submitted.status === 'queued'
        ? { sequence: submitted.sequence, generation: submitted.generation, target, confirmed }
        : null;
  }

  private handle({ event, generation }: SessionEvent): void {
    const pending = this.pending;
    if (
      !pending ||
      pending.generation !== generation ||
      event.kind !== 'command-result' ||
      event.acknowledgement.sequence !== pending.sequence
    )
      return;
    this.pending = null;
    const result = event.acknowledgement.result;
    if (result === 'cancelled' || result.accepted) return;
    if (result.reason === 'busy' && !pending.confirmed) {
      const building = this.ports.world()?.buildings.find((b) => b.id === pending.target);
      if (!building) return;
      this.warningValue.set({ target: building.id, buildingId: building.buildingId });
      this.ports.setUiFocused(true);
    } else if (result.reason === 'capacity')
      this.ports.message('Make room in your bag for the building and everything it holds.');
    else if (result.reason === 'out-of-reach')
      this.ports.message('Move within two metres to deconstruct this building.');
    else this.ports.message('This building cannot be removed right now.');
  }
}
