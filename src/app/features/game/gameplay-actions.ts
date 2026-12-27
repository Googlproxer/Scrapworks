import type { ActionFrame } from '@contracts/input';
import { TOOLBAR_SLOTS } from '@contracts/toolbar';

interface GameplayActionPorts {
  activeSlot(): number;
  selectSlot(slot: number): void;
  toggleFieldKit(): void;
  /** Whether the player is placing something, which borrows the shoulder button to rotate it. */
  placing(): boolean;
  salvaging(): boolean;
  salvageNearby(): void;
  stopSalvage(): void;
}

/** Turns the player's buttons into salvage, toolbar and field kit actions. */
export class GameplayActions {
  /** Salvage lasts while its button is held. */
  private salvageHeld = false;

  public constructor(private readonly ports: GameplayActionPorts) {}

  /** Salvage was started by a held button elsewhere, such as the contextual one. */
  public holdSalvage(): void {
    this.salvageHeld = true;
  }

  public apply({ context, states }: ActionFrame): void {
    if (context !== 'gameplay') {
      // An unfocused window keeps simulating but never reports the held key's release.
      if (this.salvageHeld) this.releaseSalvage();
      return;
    }

    const pressed = (name: string): boolean => {
      const state = states[name];
      return state?.kind === 'button' && state.pressed;
    };

    const released = (name: string): boolean => {
      const state = states[name];
      return state?.kind === 'button' && state.released;
    };

    if (pressed('salvage')) {
      this.salvageHeld = true;
      this.ports.salvageNearby();
    }
    if (released('salvage')) this.releaseSalvage();
    // Releasing the contextual button ends only the salvage it started.
    if (released('act') && this.salvageHeld) this.releaseSalvage();
    // Building turns the shared shoulder button into the other rotation.
    const turning = pressed('rotatePlacementBack') && this.ports.placing();
    if (pressed('toggleSalvage') && !turning) {
      if (this.ports.salvaging()) this.ports.stopSalvage();
      else this.ports.salvageNearby();
    }
    for (let slot = 0; slot < TOOLBAR_SLOTS; slot++)
      if (pressed(`slot${slot + 1}`)) this.ports.selectSlot(slot);
    if (pressed('previousSlot')) this.step(-1);
    if (pressed('nextSlot')) this.step(1);
    if (pressed('inventory')) this.ports.toggleFieldKit();
  }

  private step(by: number): void {
    this.ports.selectSlot((this.ports.activeSlot() + by + TOOLBAR_SLOTS) % TOOLBAR_SLOTS);
  }

  private releaseSalvage(): void {
    this.salvageHeld = false;
    this.ports.stopSalvage();
  }
}
