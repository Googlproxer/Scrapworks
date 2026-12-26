import { Component, DestroyRef, effect, ElementRef, inject, viewChild } from '@angular/core';
import { GameRuntimeService } from '../../game/game-runtime.service';
import { UiInputAdapterService } from '../ui-input-adapter.service';

/** CSS pixels between the control and the frame's inner edge. */
const GAP = 1;

/**
 * Frames the control a controller is on. Browsers hide their own focus outline after a mouse click
 * and scroll regions cut it off, so this one is drawn above every panel and dialog instead.
 */
@Component({
  selector: 'app-controller-focus',
  templateUrl: './controller-focus.component.html',
  styleUrl: './controller-focus.component.scss',
})
export class ControllerFocusComponent {
  private readonly adapter = inject(UiInputAdapterService);
  private readonly frame = viewChild.required<ElementRef<HTMLElement>>('frame');
  private placed = '';

  public constructor() {
    const runtime = inject(GameRuntimeService);
    effect(() => {
      const target = this.adapter.controllerFocus();
      const frame = this.frame().nativeElement;
      this.placed = '';
      if (frame.matches(':popover-open')) frame.hidePopover();
      // Showing it again puts it above a dialog opened since.
      if (target) frame.showPopover();
      this.follow(target);
    });
    // The control moves when its panel scrolls or redraws, so the frame checks once per frame.
    inject(DestroyRef).onDestroy(
      runtime.subscribeActions(() => this.follow(this.adapter.controllerFocus())),
    );
  }

  private follow(target: HTMLElement | null): void {
    if (!target) return;
    const view = target.ownerDocument.defaultView;
    if (!view) return;
    let { left, top, right, bottom } = target.getBoundingClientRect();
    // Only the part its scroll regions show is framed.
    for (let parent = target.parentElement; parent; parent = parent.parentElement) {
      const style = view.getComputedStyle(parent);
      if (style.overflowX === 'visible' && style.overflowY === 'visible') continue;
      const clip = parent.getBoundingClientRect();
      left = Math.max(left, clip.left);
      top = Math.max(top, clip.top);
      right = Math.min(right, clip.right);
      bottom = Math.min(bottom, clip.bottom);
    }
    const visible = right - left > 1 && bottom - top > 1;
    const placed = visible
      ? `translate(${left - GAP}px, ${top - GAP}px)|${right - left + 2 * GAP}|${bottom - top + 2 * GAP}`
      : 'hidden';
    if (placed === this.placed) return;
    this.placed = placed;
    const { style } = this.frame().nativeElement;
    style.visibility = visible ? 'visible' : 'hidden';
    if (!visible) return;
    const [transform, width, height] = placed.split('|');
    style.transform = transform;
    style.width = `${width}px`;
    style.height = `${height}px`;
  }
}
