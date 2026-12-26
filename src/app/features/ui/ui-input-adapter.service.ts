import { DestroyRef, effect, inject, Service, signal } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { fromEvent, merge, Subscription } from 'rxjs';
import type { ActionFrame, InputVector } from '@contracts/input';
import { GameRuntimeService } from '../game/game-runtime.service';
import { GameMenuComponent } from './game-menu/game-menu.component';
import { UiService } from './ui.service';

type Direction = 'up' | 'down' | 'left' | 'right';

const FOCUSABLE =
  'button,input,select,textarea,a[href],summary,[tabindex],[contenteditable="true"]';
/** A surface over its screen, such as a detail drawer, that keeps a controller inside until closed. */
const LAYER = '[data-controller-layer]';
/** CSS pixels a fully tilted stick scrolls in a second. */
const SCROLL_SPEED = 1400;

@Service({ autoProvided: false })
export class UiInputAdapterService {
  private readonly runtime = inject(GameRuntimeService);
  private readonly ui = inject(UiService);
  private readonly document = inject(DOCUMENT);
  private page?: HTMLElement;
  private readonly subscriptions = new Subscription();
  private attachment?: Subscription;
  private lastDirection = '';
  private nextRepeat = 0;
  private lastFrame = 0;
  /** The control a controller last held, kept while it is briefly disabled or redrawn. */
  private held: {
    element: HTMLElement;
    panel: HTMLElement | null;
    layer: HTMLElement | null;
    bounds: DOMRect;
  } | null = null;
  /** The dialog whose first control was already picked, so later choices stay with the player. */
  private settled: Element | null = null;
  /** Where the player left each tab, so coming back continues from there. */
  private readonly leftAt = new WeakMap<HTMLElement, HTMLElement>();
  private readonly controllerFocusValue = signal<HTMLElement | null>(null);
  /** The control the controller's focus frame surrounds, or null while it is not steering a menu. */
  public readonly controllerFocus = this.controllerFocusValue.asReadonly();

  public constructor() {
    effect(() =>
      this.document.documentElement.toggleAttribute('data-controller', this.usingController()),
    );
    inject(DestroyRef).onDestroy(() =>
      this.document.documentElement.removeAttribute('data-controller'),
    );
    this.subscriptions.add(this.runtime.subscribeActions((frame) => this.dispatch(frame)));
    inject(DestroyRef).onDestroy(() => this.subscriptions.unsubscribe());
  }

  public attach(page: HTMLElement): void {
    this.attachment?.unsubscribe();
    const attachment = new Subscription();
    this.attachment = attachment;
    this.subscriptions.add(attachment);
    this.page = page;
    const document = page.ownerDocument;
    const capturedPointers = new Map<number, Set<number>>();
    const capturedClicks = new Set<number>();

    const keyboard = (event: KeyboardEvent) => {
      if (this.runtime.inspectorActive()) {
        // Inspector can render outside this page. Releases still clear old app input,
        // including releases its native widgets have already handled.
        if (event.type === 'keyup')
          this.runtime.handleUiKeyboard({ code: event.code, down: false });
        return;
      }
      const target = event.target as HTMLElement | null;
      if (!target || (!page.contains(target) && !this.ui.activeElement?.contains(target))) return;
      if (target.tagName === 'CANVAS') {
        if (event.code === 'Escape' && event.type === 'keydown' && !event.repeat) {
          event.preventDefault();
          this.openMenu();
        }
        return;
      }
      if (event.defaultPrevented) return;
      if (event.type === 'keydown' && event.code === 'Tab' && !this.runtime.capturingBinding())
        return;
      const editable =
        target.matches('input,textarea,select') ||
        target.isContentEditable ||
        this.scrollable(target);
      if (
        this.runtime.handleUiKeyboard({
          code: event.code,
          down: event.type === 'keydown',
          repeat: event.repeat,
          composing: event.isComposing,
          editable,
        })
      )
        event.preventDefault();
    };

    const pointer = (event: PointerEvent) => {
      if (event.type !== 'pointerdown') {
        const buttons = capturedPointers.get(event.pointerId);
        if (!buttons) return;
        const released = event.type === 'pointercancel' ? [...buttons] : [event.button];
        for (const button of released) {
          if (buttons.delete(button)) this.runtime.handleUiPointer({ button, down: false });
          if (event.type === 'pointercancel') capturedClicks.delete(button);
        }
        if (!buttons.size) capturedPointers.delete(event.pointerId);
        return;
      }
      capturedClicks.delete(event.button);
      if (this.runtime.inspectorActive()) return;
      if (!this.runtime.capturingBinding()) return;
      const target = event.target as HTMLElement | null;
      if (
        !target ||
        target.closest('[data-capture-cancel]') ||
        !this.ui.activeElement?.contains(target)
      )
        return;
      if (this.runtime.handleUiPointer({ button: event.button, down: true })) {
        const buttons = capturedPointers.get(event.pointerId) ?? new Set<number>();
        buttons.add(event.button);
        capturedPointers.set(event.pointerId, buttons);
        capturedClicks.add(event.button);
        event.preventDefault();
      }
    };

    const click = (event: MouseEvent) => {
      if (this.runtime.inspectorActive()) {
        capturedClicks.delete(event.button);
        return;
      }
      if (event.type !== 'contextmenu' && event.detail === 0) return;
      if (!capturedClicks.delete(event.button)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const focus = (event: FocusEvent) => {
      if (this.runtime.inspectorActive()) return;
      const target = event.target as HTMLElement | null;
      if (!target || (!page.contains(target) && !this.ui.activeElement?.contains(target))) return;
      if (target.tagName === 'CANVAS' && this.runtime.fieldKitOpen()) {
        page.querySelector<HTMLElement>('[data-kit-heading]')?.focus();
        return;
      }
      this.runtime.setUiFocused(target.tagName !== 'CANVAS');
    };

    attachment.add(
      merge(
        fromEvent<KeyboardEvent>(document, 'keydown'),
        fromEvent<KeyboardEvent>(document, 'keyup'),
      ).subscribe(keyboard),
    );
    attachment.add(
      merge(
        fromEvent<PointerEvent>(document, 'pointerdown'),
        fromEvent<PointerEvent>(document, 'pointerup'),
        fromEvent<PointerEvent>(document, 'pointercancel'),
      ).subscribe(pointer),
    );
    attachment.add(
      merge(
        fromEvent<MouseEvent>(document, 'click', { capture: true }),
        fromEvent<MouseEvent>(document, 'auxclick', { capture: true }),
        fromEvent<MouseEvent>(document, 'contextmenu', { capture: true }),
      ).subscribe(click),
    );
    attachment.add(() => {
      for (const buttons of capturedPointers.values())
        for (const button of buttons) this.runtime.handleUiPointer({ button, down: false });
      capturedPointers.clear();
      capturedClicks.clear();
    });
    attachment.add(fromEvent<FocusEvent>(document, 'focusin').subscribe(focus));
  }

  public openMenu(): void {
    if (
      !this.runtime.isBusy() &&
      !this.runtime.inspectorActive() &&
      this.runtime.currentSceneKey() === 'Game'
    )
      this.ui.openUIDialog('game-menu', GameMenuComponent, { ariaLabelledBy: 'game-menu-title' });
  }

  private usingController(): boolean {
    return this.runtime.activeController() !== null;
  }

  private dispatch(frame: ActionFrame): void {
    const now = performance.now();
    const seconds = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (frame.context !== 'ui' || !this.usingController()) {
      this.held = null;
      this.controllerFocusValue.set(null);
    }
    if (this.runtime.isBusy()) return;
    if (this.runtime.inspectorActive()) {
      this.lastDirection = '';
      this.nextRepeat = 0;
      return;
    }
    if (this.runtime.capturingBinding()) return;

    const pressed = (name: string) => {
      const action = frame.states[name];
      return action?.kind === 'button' && action.pressed;
    };

    if (frame.context === 'gameplay') {
      if (pressed('menu')) this.openMenu();
      return;
    }
    if (frame.context !== 'ui') return;
    const root = this.ui.activeElement ?? this.page;
    const controller = this.usingController();
    if (root && controller) this.holdFocus(root);
    const active = (this.held?.element ?? root?.ownerDocument.activeElement) as
      HTMLElement | null | undefined;
    if (
      pressed('inventory') &&
      !this.ui.activeElement &&
      this.runtime.fieldKitOpen() &&
      !this.runtime.workExitWarning()
    ) {
      this.runtime.toggleFieldKit();
      return;
    }
    if (pressed('cancel') || pressed('menu')) {
      const cancelAssignment =
        !this.ui.activeElement && this.runtime.fieldKitOpen()
          ? root?.querySelector<HTMLButtonElement>('[data-assignment-cancel]:enabled')
          : null;
      const back = root && this.backButton(root, active);
      const returnTo = root && controller && this.returnTarget(root, active);
      if (this.runtime.workExitWarning()) this.runtime.resolveWorkExit(false);
      else if (this.runtime.deconstructionWarning()) this.runtime.resolveDeconstruction(false);
      else if (active?.hasAttribute('data-help-open'))
        active.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      else if (cancelAssignment) cancelAssignment.click();
      else if (back) back.click();
      else if (returnTo) returnTo.focus();
      else if (!this.ui.closeTopDialog() && this.runtime.currentSceneKey() === 'Game') {
        if (this.runtime.fieldKitOpen()) this.runtime.toggleFieldKit();
        else this.runtime.focusViewport();
      }
      return;
    }
    if (!root) return;
    for (const [name, step] of [
      ['previousTab', -1],
      ['nextTab', 1],
    ] as const)
      if (pressed(name)) {
        this.stepTab(root, step);
        return;
      }
    // The winding directions own the arrow keys on a focused handle. A controller winds with its
    // other stick from anywhere on the screen, so that stick cannot also scroll.
    if (!controller && active?.closest('[data-winding]')) return;
    if (!controller || !this.showsWinding(root)) {
      const scroll = frame.states['scroll'];
      if (scroll?.kind === 'vector2') this.scroll(root, active, scroll.value, seconds);
    }
    if (pressed('submit')) {
      this.settled = root;
      if (
        active &&
        root.contains(active) &&
        !active.matches('textarea') &&
        !active.isContentEditable &&
        !active.matches(':disabled')
      )
        this.activate(active, frame);
      return;
    }
    const navigation = frame.states['navigate'];
    const value = navigation?.kind === 'vector2' ? navigation.value : { x: 0, y: 0 };
    const direction =
      Math.abs(value.x) > 0.5 && Math.abs(value.x) >= Math.abs(value.y)
        ? value.x > 0
          ? 'right'
          : 'left'
        : Math.abs(value.y) > 0.5
          ? value.y > 0
            ? 'up'
            : 'down'
          : '';
    if (!direction) {
      this.lastDirection = '';
      return;
    }
    if (direction === this.lastDirection && now < this.nextRepeat) return;
    this.settled = root;
    this.nextRepeat = now + (direction === this.lastDirection ? 110 : 350);
    this.lastDirection = direction;
    if (active && root.contains(active)) {
      if (this.moveItem(active, direction, frame)) return;
      if (this.moveWithinTabs(active, direction)) return;
    }
    const forward = direction === 'right' || direction === 'down';
    if (active && root.contains(active) && (direction === 'right' || direction === 'left')) {
      if (active instanceof HTMLSelectElement) {
        for (
          let index = active.selectedIndex + (forward ? 1 : -1);
          index >= 0 && index < active.options.length;
          index += forward ? 1 : -1
        ) {
          const option = active.options[index];
          if (option.disabled || option.hidden || option.closest('optgroup:disabled')) continue;
          active.selectedIndex = index;
          active.dispatchEvent(new Event('change', { bubbles: true }));
          break;
        }
        return;
      }
      if (
        active instanceof HTMLInputElement &&
        (active.type === 'range' || active.type === 'number') &&
        active.step !== 'any'
      ) {
        const previous = active.value;
        if (forward) active.stepUp();
        else active.stepDown();
        if (active.value !== previous) active.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
    }
    this.moveSpatially(this.layerOf(root, active) ?? root, active ?? null, direction);
  }

  /** The open surface a controller is steering, or null when it is on the screen itself. */
  private layerOf(root: HTMLElement, element: HTMLElement | null | undefined): HTMLElement | null {
    const layer = this.usingController() ? element?.closest<HTMLElement>(LAYER) : null;
    return layer && root.contains(layer) ? layer : null;
  }

  private showsWinding(root: HTMLElement): boolean {
    return [...root.querySelectorAll<HTMLElement>('[data-winding]')].some((handle) =>
      this.shown(handle),
    );
  }

  /** The list a controller came from, named by the area beside it that shows the chosen entry. */
  private returnTarget(
    root: HTMLElement,
    active: HTMLElement | null | undefined,
  ): HTMLElement | undefined {
    const selector = active
      ?.closest('[data-controller-return]')
      ?.getAttribute('data-controller-return');
    return selector
      ? [...root.querySelectorAll<HTMLElement>(selector)].find((element) => this.available(element))
      : undefined;
  }

  /** What closes the innermost open surface, before Back closes the whole screen. */
  private backButton(
    root: HTMLElement,
    active: HTMLElement | null | undefined,
  ): HTMLElement | undefined {
    const layer = active?.closest<HTMLElement>(LAYER);
    return [layer && root.contains(layer) ? layer : null, root]
      .flatMap((area) => [
        ...(area?.querySelectorAll<HTMLElement>(`${LAYER} [data-controller-back]`) ?? []),
      ])
      .find((button) => this.available(button));
  }

  /** Clicks with the keyboard modifiers a mouse player would hold for the same shortcut. */
  private activate(element: HTMLElement, frame: ActionFrame): void {
    const shiftKey = holding(frame, 'quickModifier');
    const ctrlKey = holding(frame, 'bulkModifier');
    // Links read a held Ctrl as "open elsewhere".
    if ((!shiftKey && !ctrlKey) || element.matches('a')) element.click();
    else
      element.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey, ctrlKey }),
      );
  }

  /** Holding the quick modifier carries a reorderable item along, as Alt does on the keyboard. */
  private moveItem(active: HTMLElement, direction: Direction, frame: ActionFrame): boolean {
    if (direction !== 'left' && direction !== 'right') return false;
    const key = direction === 'left' ? 'ArrowLeft' : 'ArrowRight';
    if (
      !holding(frame, 'quickModifier') ||
      !active.getAttribute('aria-keyshortcuts')?.includes('Alt+' + key)
    )
      return false;
    active.dispatchEvent(
      new KeyboardEvent('keydown', { key, altKey: true, bubbles: true, cancelable: true }),
    );
    return true;
  }

  /** The tabs the shoulder buttons step through: the first ones shown across the top. */
  private mainTabs(root: HTMLElement): HTMLElement[] {
    const list = [...root.querySelectorAll<HTMLElement>('[role="tablist"]')].find(
      (element) =>
        element.getAttribute('aria-orientation') !== 'vertical' && this.available(element),
    );
    return [...(list?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])].filter((tab) =>
      this.available(tab),
    );
  }

  private stepTab(root: HTMLElement, step: number): void {
    const tabs = this.mainTabs(root);
    if (tabs.length < 2) return;
    const current = tabs.findIndex((tab) => tab.getAttribute('aria-selected') === 'true');
    tabs[(Math.max(current, 0) + step + tabs.length) % tabs.length].click();
  }

  /**
   * Keep one visible control in the player's hands. A redraw, a tab change or a control turning
   * disabled would otherwise drop focus to the page and leave the controller with nothing.
   */
  private holdFocus(root: HTMLElement): void {
    // The world behind a closed kit is not a menu to steer.
    const menu =
      !!this.ui.activeElement ||
      this.runtime.fieldKitOpen() ||
      this.runtime.currentSceneKey() !== 'Game';
    const focused = this.document.activeElement as HTMLElement | null;
    const steerable =
      !!focused &&
      root.contains(focused) &&
      focused.tagName !== 'CANVAS' &&
      focused.tabIndex >= 0 &&
      // Choosing a tab focuses it, but its panel is where the player continues.
      !this.mainTabs(root).includes(focused) &&
      this.shown(focused);
    let element = steerable ? focused : null;
    // Details can arrive after the dialog opens, so its start is taken until the player steers.
    if (root !== this.settled && steerable && this.ui.activeElement) {
      const start = this.start(root);
      if (start) {
        this.settled = root;
        start.focus();
        element = start;
      }
    }
    if (!element && menu) {
      const held = this.held?.element;
      // A control that is only disabled for a moment gets its focus back when it returns.
      if (held && root.contains(held) && this.shown(held)) element = held;
      else element = this.landing(root, focused);
      if (element && this.available(element)) element.focus({ preventScroll: element === held });
    }
    if (element) {
      const panel = element.closest<HTMLElement>('[role="tabpanel"]');
      if (panel) this.leftAt.set(panel, element);
      this.held = {
        element,
        panel,
        // A control that was just removed no longer knows which surface it was on.
        layer: element.closest<HTMLElement>(LAYER),
        bounds: element.getBoundingClientRect(),
      };
    } else this.held = null;
    this.controllerFocusValue.set(element);
  }

  /** The control a screen marks as the natural first one to steer from. */
  private start(root: HTMLElement): HTMLElement | undefined {
    if (!root.querySelector('[data-controller-start]')) return undefined;
    return this.steerables(root).find((element) => !!element.closest('[data-controller-start]'));
  }

  /** The best control to pick up when none is held. */
  private landing(root: HTMLElement, focused: HTMLElement | null): HTMLElement | null {
    const layer = this.held?.layer;
    const elements = this.steerables(
      layer && root.contains(layer) && this.shown(layer) ? layer : root,
    );
    const panel = [...root.querySelectorAll<HTMLElement>('[role="tabpanel"]')].find((candidate) =>
      this.shown(candidate),
    );
    const left = panel && this.leftAt.get(panel);
    if (left && elements.includes(left)) return left;
    const held = this.held;
    if (held && root.contains(held.panel ?? root) && (!held.panel || held.panel === panel)) {
      // Its control went away: take the nearest one, as when crafting empties a slot.
      const distance = (element: HTMLElement) => {
        const rect = element.getBoundingClientRect();
        return Math.hypot(
          rect.left + rect.right - held.bounds.left - held.bounds.right,
          rect.top + rect.bottom - held.bounds.top - held.bounds.bottom,
        );
      };

      const sameScreen = elements.filter((element) => !held.panel || held.panel.contains(element));
      if (sameScreen.length)
        return sameScreen.reduce((best, element) =>
          distance(element) < distance(best) ? element : best,
        );
    }
    const start = this.start(root);
    if (start) return start;
    // A focused heading announces where the player arrived; its controls come next.
    if (focused && root.contains(focused) && (!panel || panel.contains(focused))) {
      const next = elements.find(
        (element) =>
          !element.closest('header') &&
          (focused.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      );
      if (next) return next;
    }
    return (
      elements.find((element) => panel?.contains(element)) ??
      elements.find((element) => !element.closest('header')) ??
      elements[0] ??
      null
    );
  }

  /** Scroll the region around the held control, then keep the held control in sight. */
  private scroll(
    root: HTMLElement,
    active: HTMLElement | null | undefined,
    value: InputVector,
    seconds: number,
  ): void {
    if (!value.x && !value.y) return;

    const scroller = (from: HTMLElement) => {
      for (
        let element: HTMLElement | null = from;
        element && root.contains(element);
        element = element.parentElement
      )
        if (this.overflows(element)) return element;
      return null;
    };

    let region = active && root.contains(active) ? scroller(active) : null;
    if (!region)
      for (const content of (this.layerOf(root, active) ?? root).querySelectorAll<HTMLElement>(
        '.sw-scroll-region,[role="tabpanel"]',
      )) {
        region = this.shown(content) ? scroller(content) : null;
        if (region) break;
      }
    if (!region) return;
    region.scrollBy({
      left: value.x * SCROLL_SPEED * seconds,
      top: -value.y * SCROLL_SPEED * seconds,
      behavior: 'instant',
    });
    if (!active || !region.contains(active) || active === region) return;
    const view = region.getBoundingClientRect();

    const middle = (element: HTMLElement) => {
      const rect = element.getBoundingClientRect();
      return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
    };

    const inside = (element: HTMLElement) => {
      const { x, y } = middle(element);
      return x >= view.left && x <= view.right && y >= view.top && y <= view.bottom;
    };

    if (inside(active)) return;
    const from = middle(active);

    const away = (element: HTMLElement) => {
      const { x, y } = middle(element);
      return Math.hypot(x - from.x, y - from.y);
    };

    const nearest = this.steerables(region)
      .filter(inside)
      .sort((a, b) => away(a) - away(b))[0];
    nearest?.focus({ preventScroll: true });
  }

  private overflows(element: HTMLElement): boolean {
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    return (
      !!style &&
      ((element.scrollHeight > element.clientHeight + 1 && /auto|scroll/.test(style.overflowY)) ||
        (element.scrollWidth > element.clientWidth + 1 && /auto|scroll/.test(style.overflowX)))
    );
  }

  /** Controls the direction pad can reach, leaving scroll wrappers and shoulder-button tabs out. */
  private steerables(root: HTMLElement): HTMLElement[] {
    const tabs = this.usingController() ? this.mainTabs(root) : [];
    const focusable = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (element) =>
        element.tagName !== 'CANVAS' &&
        element.tabIndex >= 0 &&
        this.available(element) &&
        !tabs.includes(element),
    );
    // Scroll regions remain native Tab stops, but their child controls own spatial navigation.
    return focusable.filter(
      (element) => !focusable.some((child) => child !== element && element.contains(child)),
    );
  }

  private available(element: HTMLElement): boolean {
    return !element.matches(':disabled,[aria-disabled="true"]') && this.shown(element);
  }

  private shown(element: HTMLElement): boolean {
    return (
      element.isConnected &&
      !element.closest('[inert],[aria-hidden="true"]') &&
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      element.getClientRects().length > 0
    );
  }

  private scrollable(element: HTMLElement): boolean {
    if (element.tabIndex < 0) return false;
    const style = element.ownerDocument.defaultView?.getComputedStyle(element);
    return (
      !!style &&
      ((element.scrollWidth > element.clientWidth && /auto|scroll/.test(style.overflowX)) ||
        (element.scrollHeight > element.clientHeight && /auto|scroll/.test(style.overflowY)))
    );
  }

  private moveWithinTabs(active: HTMLElement, direction: Direction): boolean {
    if (active.getAttribute('role') !== 'tab') return false;
    const tablist = active.closest('[role="tablist"]');
    if (!tablist) return false;
    const vertical = tablist.getAttribute('aria-orientation') === 'vertical';
    if (vertical !== (direction === 'up' || direction === 'down')) return false;
    const tabs = [...tablist.querySelectorAll<HTMLElement>('[role="tab"]')].filter((tab) =>
      this.available(tab),
    );
    const index = tabs.indexOf(active);
    if (index < 0 || tabs.length < 2) return true;
    const step = direction === 'right' || direction === 'down' ? 1 : -1;
    const next = tabs[(index + step + tabs.length) % tabs.length];
    next.focus();
    next.click();
    return true;
  }

  private moveSpatially(root: HTMLElement, active: HTMLElement | null, direction: Direction): void {
    const elements = this.steerables(root);
    if (!elements.length) return;
    if (!active || active.tagName === 'CANVAS' || !root.contains(active) || !this.shown(active)) {
      elements[0].focus();
      return;
    }

    const children = elements.filter((element) => element !== active && active.contains(element));
    if (children.length) {
      const bounds = active.getBoundingClientRect();
      const visibleChildren = children.filter((element) => {
        const rect = element.getBoundingClientRect();
        return (
          rect.top < bounds.bottom &&
          rect.bottom > bounds.top &&
          rect.left < bounds.right &&
          rect.right > bounds.left
        );
      });
      const entries = visibleChildren.length ? visibleChildren : children;
      (direction === 'down' || direction === 'right' ? entries[0] : entries.at(-1))?.focus();
      return;
    }

    const origin = active.getBoundingClientRect();
    const scrollRegion = active.closest('[role="region"][tabindex]');
    const vertical = direction === 'up' || direction === 'down';
    const forward = direction === 'down' || direction === 'right';
    const originStart = vertical ? origin.top : origin.left;
    const originEnd = vertical ? origin.bottom : origin.right;
    const originCrossStart = vertical ? origin.left : origin.top;
    const originCrossEnd = vertical ? origin.right : origin.bottom;
    const reach = elements.flatMap((element) => {
      if (element === active) return [];
      const rect = element.getBoundingClientRect();
      const start = vertical ? rect.top : rect.left;
      const end = vertical ? rect.bottom : rect.right;
      const crossStart = vertical ? rect.left : rect.top;
      const crossEnd = vertical ? rect.right : rect.bottom;
      const distance = forward ? start - originEnd : originStart - end;
      // Overlapping controls are in the same row/column, not the requested direction.
      if (distance < -1) return [];
      const crossGap = Math.max(originCrossStart - crossEnd, crossStart - originCrossEnd, 0);
      const centerDistance = Math.abs((start + end - originStart - originEnd) / 2);
      const crossDistance = Math.abs(
        (crossStart + crossEnd - originCrossStart - originCrossEnd) / 2,
      );
      return [
        {
          element,
          inRegion: !!scrollRegion?.contains(element),
          aligned: crossGap === 0,
          sideways: crossGap > centerDistance,
          crossGap,
          distance,
          crossDistance,
        },
      ];
    });
    // Avoid jumping almost sideways to a remote footer at the edge of a row.
    const candidates = reach.filter((candidate) => !candidate.sideways);
    if (!candidates.length && this.usingController()) {
      // A press that does nothing feels broken, so a controller settles for the closest control.
      reach.sort((a, b) => a.distance + a.crossGap - b.distance - b.crossGap);
      reach[0]?.element.focus();
      return;
    }
    candidates.sort(
      (left, right) =>
        Number(right.inRegion) - Number(left.inRegion) ||
        Number(right.aligned) - Number(left.aligned) ||
        left.distance - right.distance ||
        left.crossDistance - right.crossDistance,
    );
    candidates[0]?.element.focus();
  }
}

function holding(frame: ActionFrame, name: string): boolean {
  const action = frame.states[name];
  return action?.kind === 'button' && action.held;
}
