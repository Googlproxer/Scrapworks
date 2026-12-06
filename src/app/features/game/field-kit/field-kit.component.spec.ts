import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import type { ActionFrame, BindingProfile } from '@contracts/input';
import { defaultProfile } from '@contracts/input';
import type { WorldView } from '@contracts/world';
import type { OpeningCommand } from '@contracts/opening';
import { Simulation } from '@simulation/simulation';
import { REVISED_OPENING } from '@content/opening';
import { GameRuntimeService } from '../game-runtime.service';
import { editableView } from '../../../../testing/editable-view';
import { FieldKitComponent } from './field-kit.component';

describe('Field kit opening UI', () => {
  const definition = {
    version: 1 as const,
    id: 'field-kit-test',
    grid: { origin: { x: 0, z: 0 }, columns: 10, rows: 10, metresPerCell: 2 },
    terrain: Array<string>(100).fill('soil'),
    spawn: { x: 1, y: 0, z: 1 },
    deposits: [],
    blockers: [],
  };
  let emit: (frame: ActionFrame) => void;
  const world = signal<WorldView | null>(null);
  const profile = signal<BindingProfile>(structuredClone(defaultProfile));
  const runtime = {
    world,
    settings: { profile },
    selection: signal<string | null>(null),
    fieldKitOpen: signal(true),
    workExitWarning: signal(false),
    restoreRevision: signal(0),
    command: vi.fn<(command: OpeningCommand) => void>(),
    toggleFieldKit: vi.fn(),
    focusViewport: vi.fn(),
    resolveWorkExit: vi.fn(),
    requestWorkExit: vi.fn((continuation: () => void) => continuation()),
    subscribeActions: vi.fn((listener: (frame: ActionFrame) => void) => {
      emit = listener;
      return () => undefined;
    }),
  };

  beforeEach(() => {
    const simulation = new Simulation(definition);
    world.set(simulation.view);
    simulation.dispose();
    runtime.fieldKitOpen.set(true);
    runtime.workExitWarning.set(false);
    runtime.restoreRevision.set(0);
    profile.set(structuredClone(defaultProfile));
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [FieldKitComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }],
    });
  });

  it('presents all 24 slots, explicit empty state and accessible opening guidance', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.bag li')).toHaveLength(24);
    expect(root.textContent).toContain('Bare hands');
    expect(root.textContent).toContain('8 more scrap for research and crafting');
    expect(root.querySelector('[aria-labelledby="nearby-title"]')).toBeNull();
    expect(getComputedStyle(root.querySelector('#research-panel')!).display).toBe('none');
    root.querySelector<HTMLButtonElement>('#research-tab')!.click();
    await fixture.whenStable();
    expect(root.querySelector('[aria-pressed]')?.getAttribute('aria-pressed')).toBe('true');
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('submits handcraft and research requests without mutating a completed worker view', async () => {
    const view = editableView(world()!);
    view.opening!.ledgers['improvised-tools'] = { consumed: { scrap: 4 }, work: 6, unlocked: true };
    view.opening!.extracted = { scrap: 8 };
    world.set(view);
    const before = structuredClone(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Handcraft 1')!
      .click();
    expect(runtime.command.mock.calls.map(([command]) => command)).toEqual([
      { type: 'handcraft-ui', visible: true },
      { type: 'craft', recipe: 'scrap-prybar', quantity: 1 },
    ]);
    root.querySelector<HTMLButtonElement>('#research-tab')!.click();
    await fixture.whenStable();
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Queue Material recovery')!
      .click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'research-queue',
      action: 'add',
      technology: 'material-recovery',
    });
    expect(world()).toEqual(before);
  });

  it('exposes one active queue, keyboard reorder/removal controls, retained progress and stable focus', async () => {
    const view = editableView(world()!);
    for (const technology of REVISED_OPENING.technologies.slice(0, 2))
      view.opening!.ledgers[technology.id] = {
        consumed: {},
        work: technology.seconds,
        unlocked: true,
      };
    view.opening!.state.researchQueue = ['mechanical-assembly', 'electrical-assembly'];
    view.opening!.state.fieldEnabled = true;
    view.opening!.ledgers['mechanical-assembly'] = {
      consumed: { scrap: 1 },
      work: 2,
      unlocked: false,
    };
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.querySelector<HTMLButtonElement>('#research-tab')!.click();
    await fixture.whenStable();
    expect(root.querySelector('.research-queue [role="status"]')?.textContent).toContain(
      'Current: Mechanical assembly',
    );
    expect(root.querySelector('.research-queue .research-requirements')?.textContent).toContain(
      '2 Metal plate',
    );
    expect(
      root.querySelector(
        '[aria-labelledby="technology-mechanical-assembly"] .research-requirements',
      )?.textContent,
    ).toContain('6 s fully supplied');
    const move = root.querySelector<HTMLButtonElement>(
      '[aria-label="Move down: Mechanical assembly"]',
    )!;
    move.focus();
    move.click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'research-queue',
      action: 'move',
      technology: 'mechanical-assembly',
      index: 1,
    });
    expect(document.activeElement?.id).toBe('queue-title');
    root
      .querySelector<HTMLButtonElement>('[aria-label="Remove Mechanical assembly from queue"]')!
      .click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'research-queue',
      action: 'remove',
      technology: 'mechanical-assembly',
    });
    const updated = editableView(world()!);
    updated.opening!.state.researchQueue = ['electrical-assembly'];
    world.set(updated);
    await fixture.whenStable();
    expect(root.querySelector('.research-queue [role="status"]')?.textContent).toContain(
      'more Metal plate produced',
    );
    expect(
      root.querySelector('[aria-labelledby="technology-mechanical-assembly"]')?.textContent,
    ).toContain('Progress retained; queue to resume');
    expect(world()!.opening!.ledgers['mechanical-assembly'].work).toBe(2);
    expect(document.activeElement?.id).toBe('queue-title');
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('traps exit confirmation focus and explains completed-item retention and original-input refunds', async () => {
    runtime.workExitWarning.set(true);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const dialog = root.querySelector<HTMLElement>('[role="alertdialog"]')!;
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('Completed items remain');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect((await axe.run(root)).violations).toEqual([]);
    dialog.querySelector('button')!.click();
    expect(runtime.resolveWorkExit).toHaveBeenCalledWith(false);
    dialog.querySelectorAll('button')[1].click();
    expect(runtime.resolveWorkExit).toHaveBeenCalledWith(true);
  });

  it('retains crafting choices and worker state when switching compact work areas', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const recipe = root.querySelector<HTMLSelectElement>('#recipe')!;
    recipe.value = 'mechanical-part';
    recipe.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    const batch = root.querySelector<HTMLSelectElement>('#batch')!;
    batch.value = '5';
    batch.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    const before = structuredClone(world());
    for (const area of ['Inventory', 'Crafting']) {
      [...root.querySelectorAll<HTMLButtonElement>('.work-areas button')]
        .find((button) => button.textContent?.trim() === area)!
        .click();
      await fixture.whenStable();
    }
    expect(root.querySelector('#recipe')).toBe(recipe);
    expect(recipe.value).toBe('mechanical-part');
    expect(batch.value).toBe('5');
    expect(runtime.command).not.toHaveBeenCalled();
    expect(world()).toEqual(before);
  });

  it('replaces handcrafting with MiniFab on ownership changes without changing worker state', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const kit = root.querySelector('#field-kit');
    expect(root.querySelector('app-handcraft-panel')).not.toBeNull();
    expect(root.querySelector('app-minifab-panel')).toBeNull();
    fixture.componentInstance.workArea.set('craft');
    await fixture.whenStable();
    root.querySelector<HTMLSelectElement>('#recipe')!.focus();
    const owned = editableView(world()!);
    owned.opening!.state.minifab.owned = true;
    world.set(owned);
    await fixture.whenStable();
    expect(root.querySelector('#field-kit')).toBe(kit);
    expect(root.querySelector('app-handcraft-panel')).toBeNull();
    expect(root.querySelector('app-minifab-panel')).not.toBeNull();
    expect(fixture.componentInstance.workArea()).toBe('craft');
    expect(document.activeElement?.id).toBe('minifab-title');
    expect((await axe.run(root)).violations).toEqual([]);
    const dismantled = editableView(world()!);
    dismantled.opening!.state.minifab.owned = false;
    world.set(dismantled);
    await fixture.whenStable();
    expect(root.querySelector('app-handcraft-panel')).not.toBeNull();
    expect(root.querySelector('app-minifab-panel')).toBeNull();
    expect(runtime.command).not.toHaveBeenCalled();
    expect(world()).toEqual(dismantled);
  });

  it('restores a MiniFab request, retains compact choices and leaves existing handcraft recoverable', async () => {
    const view = editableView(world()!);
    view.opening!.state.minifab.owned = true;
    view.opening!.state.minifab.request = { recipe: 'mechanical-part', left: 7 };
    view.opening!.state.handcraft = {
      id: 'restored-job',
      recipe: 'metal-plate',
      remaining: 1,
      inputs: [{ item: 'scrap', quantity: 2 }],
      unitsLeft: 2,
    };
    world.set(view);
    const before = structuredClone(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const recipe = root.querySelector<HTMLSelectElement>('#minifab-recipe')!;
    const batch = root.querySelector<HTMLSelectElement>('#minifab-batch')!;
    expect(recipe.value).toBe('mechanical-part');
    expect(batch.value).toBe('7');
    expect(recipe.disabled).toBe(true);
    expect(root.querySelector('.retained-handcraft')?.textContent).toContain(
      'Finishing handcraft: Metal plate',
    );
    expect(runtime.command).not.toHaveBeenCalled();
    expect(world()).toEqual(before);
    const idle = editableView(world()!);
    idle.opening!.state.minifab.request = null;
    idle.opening!.ledgers['mechanical-assembly'] = { consumed: {}, work: 15, unlocked: true };
    world.set(idle);
    await fixture.whenStable();
    batch.value = '5';
    batch.dispatchEvent(new Event('change'));
    fixture.componentInstance.workArea.set('inventory');
    await fixture.whenStable();
    fixture.componentInstance.workArea.set('craft');
    await fixture.whenStable();
    expect(root.querySelector('#minifab-recipe')).toBe(recipe);
    expect(batch.value).toBe('5');
    [...root.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.trim() === 'Request 5 from MiniFab')!
      .click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'minifab',
      recipe: 'mechanical-part',
      quantity: 5,
    });
    root.querySelector<HTMLButtonElement>('.retained-handcraft button')!.click();
    expect(runtime.requestWorkExit).toHaveBeenCalled();
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'handcraft-ui', visible: false });
    expect(world()).toEqual(idle);
  });

  it('supports tab keys and reserves work geometry through craft start/completion', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const kit = root.querySelector<HTMLElement>('#field-kit')!;
    const before = kit.getBoundingClientRect();
    const cancel = root.querySelector<HTMLButtonElement>('.handcraft-status button')!;
    const cancelBox = cancel.getBoundingClientRect();
    const view = editableView(world()!);
    view.opening!.state.handcraft = {
      id: 'job1',
      recipe: 'metal-plate',
      remaining: 1,
      inputs: [{ item: 'scrap', quantity: 2 }],
      unitsLeft: 1,
    };
    world.set(view);
    await fixture.whenStable();
    expect(kit.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
    expect(
      root.querySelector('.handcraft-status button')!.getBoundingClientRect().toJSON(),
    ).toEqual(cancelBox.toJSON());
    const inventoryTab = root.querySelector<HTMLButtonElement>('#inventory-tab')!;
    inventoryTab.focus();
    inventoryTab.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
    );
    await fixture.whenStable();
    expect(root.querySelector('#research-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement?.id).toBe('research-tab');
    expect(kit.getBoundingClientRect().toJSON()).toEqual(before.toJSON());
    root
      .querySelector('#research-tab')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }),
      );
    await fixture.whenStable();
    expect(inventoryTab.getAttribute('aria-selected')).toBe('true');
    view.opening!.state.handcraft = null;
    world.set(structuredClone(view));
    await fixture.whenStable();
    expect(
      root.querySelector('.handcraft-status button')!.getBoundingClientRect().toJSON(),
    ).toEqual(cancelBox.toJSON());
  });

  it('uses real keyboard travel and selected-stick samples with equal angular gain and no stationary charge', async () => {
    const view = editableView(world()!);
    view.opening!.state.minifab.owned = true;
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const handle = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '[data-winding]',
    )!;
    const miniFabArea = [
      ...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(
        '.work-areas button',
      ),
    ].find((button) => button.textContent?.trim() === 'Crafting')!;
    miniFabArea.click();
    await fixture.whenStable();
    handle.focus();
    for (const code of ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
      handle.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
      handle.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }));
    }
    expect(runtime.command.mock.calls.map(([command]) => command)).toEqual(
      Array.from({ length: 4 }, () => ({ type: 'wind', degrees: 90 })),
    );
    runtime.command.mockClear();
    for (const code of ['ArrowDown', 'ArrowUp']) {
      handle.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true, cancelable: true }));
      handle.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true, cancelable: true }));
    }
    expect(
      runtime.command.mock.calls.reduce(
        (degrees, [command]) => degrees + (command.type === 'wind' ? Math.abs(command.degrees) : 0),
        0,
      ),
    ).toBe(360);
    runtime.command.mockClear();
    for (const value of [
      { x: 0, y: 1 },
      { x: 1, y: 0 },
      { x: 0, y: -1 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
    ])
      emit({ context: 'ui', revision: 1, states: { wind: { kind: 'vector2', value } } });
    expect(runtime.command.mock.calls.map(([command]) => command)).toEqual(
      Array.from({ length: 4 }, () => ({ type: 'wind', degrees: 90 })),
    );
    runtime.command.mockClear();
    for (let n = 0; n < 10; n++)
      emit({
        context: 'ui',
        revision: 1,
        states: { wind: { kind: 'vector2', value: { x: 0, y: 1 } } },
      });
    expect(runtime.command).not.toHaveBeenCalled();
    runtime.restoreRevision.update((value) => value + 1);
    await fixture.whenStable();
    emit({
      context: 'ui',
      revision: 2,
      states: { wind: { kind: 'vector2', value: { x: 1, y: 0 } } },
    });
    expect(runtime.command).not.toHaveBeenCalled();
    handle.blur();
    emit({
      context: 'gameplay',
      revision: 2,
      states: { wind: { kind: 'vector2', value: { x: 1, y: 0 } } },
    });
    expect(runtime.command).not.toHaveBeenCalled();
  });

  it('derives advanced-run objectives without replaying the opening and keeps the manual keyboard accessible', async () => {
    const view = editableView(world()!);
    view.opening!.state.moved = false;
    view.opening!.state.minifab.owned = true;
    for (const technology of REVISED_OPENING.technologies.filter((entry) =>
      ['wind-power', 'mixed-recycling', 'basic-logistics', 'mechanical-assembly'].includes(
        entry.id,
      ),
    ))
      view.opening!.ledgers[technology.id] = {
        unlocked: true,
        consumed: {},
        work: technology.seconds,
      };
    world.set(view);
    runtime.fieldKitOpen.set(false);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-objective-title]')?.textContent).toContain(
      'renewable workshop',
    );
    view.opening!.ledgers['laboratory-research'] = { unlocked: true, work: 45, consumed: {} };
    world.set(editableView(view));
    await fixture.whenStable();
    expect(root.querySelector('[data-objective-title]')?.textContent).toContain(
      REVISED_OPENING.technologies.find((technology) => technology.id === 'sorting-logistics')!
        .name,
    );
    const toggle = root.querySelector<HTMLButtonElement>('.guide-toggle')!;
    toggle.click();
    await fixture.whenStable();
    expect(root.querySelector<HTMLElement>('#objective-copy')!.hidden).toBe(true);
    toggle.click();
    await fixture.whenStable();
    expect(root.querySelector<HTMLElement>('#objective-copy')!.hidden).toBe(false);
    runtime.fieldKitOpen.set(true);
    await fixture.whenStable();
    root
      .querySelector<HTMLButtonElement>('#inventory-tab')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('guide-tab');
    expect(root.querySelector('#guide-panel')?.textContent).toContain('Each browser profile');
    expect((await axe.run(root)).violations).toEqual([]);
    expect(world()).toEqual(view);
  });
});
