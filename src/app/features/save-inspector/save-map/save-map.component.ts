import {
  afterRenderEffect,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { EnvironmentResources } from '@contracts/environment';
import type { WorldDefinition } from '@contracts/world';
import { fromEvent, Subscription } from 'rxjs';
import type { SavedFactory } from '../save-factory';
import {
  clampScale,
  drawMap,
  fittedView,
  MAP_COLOURS,
  mapScene,
  tileKey,
  type MapView,
} from './draw-save-map';

/** Pixels the pointer may move during a click before it counts as a drag. */
const DRAG_PIXELS = 4;
/** How far from a small thing a click still finds it. */
const REACH_PIXELS = 10;

/** What the map was asked to show. */
type Aim = readonly [SavedFactory, string | null, readonly string[]];

/** A top-down map of a saved world. The list beside it offers the same choices without a pointer. */
@Component({
  selector: 'app-save-map',
  imports: [],
  templateUrl: './save-map.component.html',
  styleUrl: './save-map.component.scss',
})
export class SaveMapComponent {
  public readonly factory = input.required<SavedFactory>();
  public readonly definition = input<WorldDefinition | null>(null);
  public readonly environment = input<EnvironmentResources | undefined>(undefined);
  public readonly selected = input<string | null>(null);
  public readonly highlighted = input<readonly string[]>([]);
  public readonly choose = output<string>();
  protected readonly colours = Object.values(MAP_COLOURS);
  protected readonly links = signal(true);
  protected readonly landHealth = signal(false);
  protected readonly pointed = signal('');
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly size = signal({ width: 0, height: 0 });
  private readonly scene = computed(() => mapScene(this.factory()));
  /** Null until the map is moved, so that a new save is always shown whole. */
  private readonly moved = linkedSignal<Aim, MapView | null>({
    source: () => [this.factory(), this.selected(), this.highlighted()],
    computation: ([factory, selected, highlighted], previous) => {
      const same = previous?.source[0] === factory;
      const target = selected ?? highlighted[0];
      return untracked(() => this.showing(target, same ? previous.value : null));
    },
  });
  private readonly fitted = computed(() => {
    const { width, height } = this.size();
    return fittedView(this.scene(), width, height);
  });
  private readonly view = computed(() => this.moved() ?? this.fitted());
  private drag?: { x: number; y: number; moved: boolean };

  public constructor() {
    const lifetime = new Subscription();
    inject(DestroyRef).onDestroy(() => lifetime.unsubscribe());
    afterRenderEffect({
      earlyRead: () => {
        const canvas = this.canvas().nativeElement;
        if (lifetime.closed || this.size().width) return;
        const observer = new ResizeObserver(() =>
          this.size.set({ width: canvas.clientWidth, height: canvas.clientHeight }),
        );
        observer.observe(canvas);
        lifetime.add(() => observer.disconnect());
        // A template listener is passive in some browsers and could not stop the page zooming.
        lifetime.add(
          fromEvent<WheelEvent>(canvas, 'wheel', { passive: false }).subscribe((event) => {
            event.preventDefault();
            this.zoom(event.deltaY < 0 ? 1.25 : 0.8, event.offsetX, event.offsetY);
          }),
        );
      },
      write: () => this.draw(),
    });
  }

  protected zoom(factor: number, x?: number, y?: number): void {
    const { width, height } = this.size();
    const view = this.view();
    const pixelsPerMetre = clampScale(view.pixelsPerMetre * factor);
    // Keep whatever is under the pointer where it is.
    const [dx, dy] = [(x ?? width / 2) - width / 2, (y ?? height / 2) - height / 2];
    const change = 1 / view.pixelsPerMetre - 1 / pixelsPerMetre;
    this.moved.set({ x: view.x + dx * change, z: view.z - dy * change, pixelsPerMetre });
  }

  protected fit(): void {
    this.moved.set(null);
  }

  protected press(event: PointerEvent): void {
    if (event.button !== 0) return;
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
    this.drag = { x: event.clientX, y: event.clientY, moved: false };
  }

  protected move(event: PointerEvent): void {
    const { drag } = this;
    if (!drag) {
      const under = this.thingAt(event.offsetX, event.offsetY)?.thing;
      this.pointed.set(
        under ? [under.name, under.statusLabel, under.id].filter(Boolean).join(' · ') : '',
      );
      return;
    }
    const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
    if (!drag.moved && Math.hypot(dx, dy) < DRAG_PIXELS) return;
    const view = this.view();
    this.moved.set({
      ...view,
      x: view.x - dx / view.pixelsPerMetre,
      z: view.z + dy / view.pixelsPerMetre,
    });
    this.drag = { x: event.clientX, y: event.clientY, moved: true };
  }

  protected release(event: PointerEvent): void {
    const { drag } = this;
    this.drag = undefined;
    if (!drag || drag.moved) return;
    const under = this.thingAt(event.offsetX, event.offsetY);
    if (under) this.choose.emit(under.thing.id);
  }

  protected cancel(): void {
    this.drag = undefined;
  }

  /** Move to a thing that is out of sight or too small to make out. */
  private showing(target: string | undefined, current: MapView | null): MapView | null {
    const at = this.scene().byId.get(target ?? '');
    if (!at || this.inView(at, current)) return current;
    const { pixelsPerMetre } = current ?? this.fitted();
    return { x: at.x, z: at.z, pixelsPerMetre: Math.max(12, pixelsPerMetre) };
  }

  private inView({ x, z }: { x: number; z: number }, view: MapView | null): boolean {
    const { width, height } = this.size();
    const { x: centreX, z: centreZ, pixelsPerMetre } = view ?? this.fitted();
    return (
      pixelsPerMetre >= 4 &&
      Math.abs(x - centreX) * pixelsPerMetre < width / 2 - 20 &&
      Math.abs(z - centreZ) * pixelsPerMetre < height / 2 - 20
    );
  }

  private thingAt(offsetX: number, offsetY: number) {
    const { width, height } = this.size();
    const { x: centreX, z: centreZ, pixelsPerMetre } = this.view();
    const x = centreX + (offsetX - width / 2) / pixelsPerMetre;
    const z = centreZ - (offsetY - height / 2) / pixelsPerMetre;
    const scene = this.scene();
    const built = scene.byTile.get(tileKey(x, z));
    if (built) return built;
    let nearest;
    let best = Math.max(REACH_PIXELS / pixelsPerMetre, 0.6);
    for (const mapped of scene.things) {
      if (mapped.tiles.length) continue;
      const distance = Math.hypot(mapped.x - x, mapped.z - z);
      if (distance < best) [nearest, best] = [mapped, distance];
    }
    return nearest;
  }

  private draw(): void {
    const canvas = this.canvas().nativeElement;
    const { width, height } = this.size();
    const context = canvas.getContext('2d');
    if (!context || !width || !height) return;
    const ratio = canvas.ownerDocument.defaultView?.devicePixelRatio ?? 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.scale(ratio, ratio);
    drawMap(context, width, height, this.view(), this.scene(), this.factory(), {
      definition: this.definition(),
      environment: this.environment(),
      links: this.links(),
      landHealth: this.landHealth(),
      selected: this.selected(),
      highlighted: new Set(this.highlighted()),
    });
  }
}
