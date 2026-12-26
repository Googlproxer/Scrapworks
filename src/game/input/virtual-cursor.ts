import type { InputVector } from '@contracts/input';

/** Viewport heights the cursor crosses in a second at full tilt. */
const SPEED = 1.1;
/** Keeps the cursor and its prompt off the very edge of the viewport. */
const MARGIN = 0.02;

/** A stick-driven pointer in viewport fractions, so resizing keeps it over the same view. */
export class VirtualCursor {
  public x = 0.5;
  public y = 0.5;
  /** The shared stick turns the camera instead of moving the cursor. */
  public cameraMode = false;

  /** Squaring the tilt gives fine control near the centre and full speed at the rim. */
  public move(stick: InputVector, seconds: number, width: number, height: number): void {
    if (!width || !height) return;
    const step = Math.hypot(stick.x, stick.y) * SPEED * seconds;
    this.x = clamp(this.x + (stick.x * step * height) / width);
    this.y = clamp(this.y - stick.y * step);
  }

  /** Straighten up for a new scene: the player stands at the centre of the view. */
  public reset(): void {
    this.x = 0.5;
    this.y = 0.5;
    this.cameraMode = false;
  }
}

function clamp(value: number): number {
  return Math.max(MARGIN, Math.min(1 - MARGIN, value));
}
