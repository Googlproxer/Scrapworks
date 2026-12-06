import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Component, computed, DestroyRef, inject, input, signal } from '@angular/core';
import { timer, Subscription } from 'rxjs';

@Component({
  selector: 'app-help-hint',
  imports: [CdkConnectedOverlay, CdkOverlayOrigin],
  templateUrl: './help-hint.html',
  styleUrl: './help-hint.scss',
})
export class HelpHint {
  public readonly label = input.required<string>();
  public readonly text = input.required<string>();
  private readonly pinned = signal(false);
  private readonly focused = signal(false);
  private readonly hovered = signal(false);
  private readonly dismissed = signal(false);
  private closeDelay?: Subscription;
  public readonly open = computed(
    () => !this.dismissed() && (this.pinned() || this.focused() || this.hovered()),
  );

  public constructor() {
    inject(DestroyRef).onDestroy(() => this.closeDelay?.unsubscribe());
  }

  public enter(): void {
    this.closeDelay?.unsubscribe();
    this.dismissed.set(false);
    this.hovered.set(true);
  }

  public leave(): void {
    this.closeDelay?.unsubscribe();
    this.closeDelay = timer(150).subscribe(() => this.hovered.set(false));
  }

  public focus(value: boolean): void {
    this.focused.set(value);
    if (value) this.dismissed.set(false);
    else this.pinned.set(false);
  }

  public toggle(): void {
    if (this.pinned()) this.dismiss();
    else {
      this.dismissed.set(false);
      this.pinned.set(true);
    }
  }

  public dismiss(event?: Event): void {
    if (!this.open()) return;
    event?.preventDefault();
    event?.stopPropagation();
    this.pinned.set(false);
    this.dismissed.set(true);
    this.hovered.set(false);
  }
}
