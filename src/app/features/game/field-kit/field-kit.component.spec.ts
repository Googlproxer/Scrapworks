import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import { page as browserPage } from 'vitest/browser';
import type { ActionFrame, BindingProfile, ControllerType } from '@contracts/input';
import { defaultProfile } from '@contracts/input';
import type { WorldView } from '@contracts/world';
import type { OpeningCommand } from '@contracts/opening';
import { Simulation } from '@simulation/simulation';
import { personalWorkSeconds, NEW_GAME_OPENING } from '@content/opening';
import { GameRuntimeService } from '../game-runtime.service';
import { FactoryProblemsService } from '../factory-problems/factory-problems.service';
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
    toolbar: () => world()?.opening?.state.toolbar,
    selectPlaceable: vi.fn(),
    selection: signal<string | null>(null),
    fieldKitOpen: signal(true),
    activeController: signal<ControllerType | null>(null),
    workExitWarning: signal(false),
    restoreRevision: signal(0),
    command: vi.fn<(command: OpeningCommand) => void>(),
    toggleFieldKit: vi.fn(),
    focusViewport: vi.fn(),
    resolveWorkExit: vi.fn(),
    requestWorkExit: vi.fn((continuation: () => void) => continuation()),
    locatedMachine: signal<string | null>(null),
    locateMachine: vi.fn(),
    machineDistance: () => null,
    depositDistance: () => 1,
    machineOnScreen: () => true,
    openMachineInspection: vi.fn(),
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
    runtime.activeController.set(null);
    runtime.workExitWarning.set(false);
    runtime.restoreRevision.set(0);
    profile.set(structuredClone(defaultProfile));
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [FieldKitComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }, FactoryProblemsService],
    });
  });

  it('presents all 24 slots, explicit empty state and accessible opening guidance', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('.bag li')).toHaveLength(24);
    expect(root.querySelector('[data-equip-slot="tool"]')?.getAttribute('aria-label')).toBe(
      'Tool slot: empty',
    );
    expect(root.querySelector('.guide-progress')?.textContent).toContain('0/8');
    expect(root.querySelector('[aria-labelledby="nearby-title"]')).toBeNull();
    expect(getComputedStyle(root.querySelector('#research-panel')!).display).toBe('none');
    const toolbar = root.querySelector('app-placeable-toolbar')!;
    expect(toolbar.getClientRects().length).toBeGreaterThan(0);
    root.querySelector<HTMLButtonElement>('#research-tab')!.click();
    await fixture.whenStable();
    expect(root.querySelector('#research-tab')?.getAttribute('aria-selected')).toBe('true');
    expect(toolbar.getClientRects()).toHaveLength(0);
    expect((await axe.run(root)).violations).toEqual([]);
    for (const tab of ['factory-tab', 'guide-tab']) {
      root.querySelector<HTMLButtonElement>(`#${tab}`)!.click();
      await fixture.whenStable();
      expect(toolbar.getClientRects(), tab).toHaveLength(0);
    }
    root.querySelector<HTMLButtonElement>('#inventory-tab')!.click();
    await fixture.whenStable();
    expect(toolbar.getClientRects().length).toBeGreaterThan(0);
  });

  it('submits handcraft and research requests without mutating a completed worker view', async () => {
    const view = editableView(world()!);
    view.opening!.ledgers['improvised-tools'] = { consumed: { scrap: 4 }, work: 6, unlocked: true };
    view.opening!.extracted = { scrap: 8 };
    view.opening!.bag.slots[0] = { item: 'scrap', quantity: 4 };
    view.inventory['scrap'] = 4;
    world.set(view);
    const before = structuredClone(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const craft = root.querySelector<HTMLButtonElement>('[data-craft-action]')!;
    craft.click();
    // One click crafts one; Shift and Ctrl multiply up to one output stack.
    craft.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(runtime.command.mock.calls.map(([command]) => command)).toEqual([
      { type: 'handcraft-ui', visible: true },
      { type: 'craft', recipe: 'scrap-prybar', quantity: 1 },
      { type: 'handcraft-ui', visible: true },
      { type: 'craft', recipe: 'scrap-prybar', quantity: 1 },
    ]);
    runtime.command.mockClear();
    root.querySelector<HTMLButtonElement>('#research-tab')!.click();
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[data-technology="material-recovery"]')!.click();
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[aria-label="Queue Material recovery"]')!.click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'research-queue',
      action: 'add',
      technology: 'material-recovery',
    });
    expect(world()).toEqual(before);
  });

  it('exposes one active queue, keyboard reorder/removal controls, retained progress and stable focus', async () => {
    const view = editableView(world()!);
    for (const technology of NEW_GAME_OPENING.technologies.slice(0, 2))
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
    expect(root.querySelector('.research-queue progress')?.getAttribute('max')).toBe('6');
    root.querySelector<HTMLButtonElement>('[data-technology="mechanical-assembly"]')!.click();
    await fixture.whenStable();
    expect(
      root.querySelector(
        '[aria-labelledby="technology-mechanical-assembly"] .research-requirements',
      )?.textContent,
    ).toContain('6 s field work');
    const move = root.querySelector<HTMLButtonElement>(
      '[aria-label="Move later: Mechanical assembly"]',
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
      'Next payment needs 1 Metal plate',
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
    const violations = (await axe.run(root)).violations;
    expect(violations.map((v) => [v.id, v.nodes.map((n) => n.html)])).toEqual([]);
    dialog.querySelector('button')!.click();
    expect(runtime.resolveWorkExit).toHaveBeenCalledWith(false);
    dialog.querySelectorAll('button')[1].click();
    expect(runtime.resolveWorkExit).toHaveBeenCalledWith(true);
  });

  it('retains crafting choices and worker state when switching compact work areas', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const recipe = root.querySelector<HTMLButtonElement>('[data-recipe="mechanical-part"]')!;
    recipe.click();
    await fixture.whenStable();
    const before = structuredClone(world());
    for (const area of ['Inventory', 'Recipes']) {
      [...root.querySelectorAll<HTMLButtonElement>('.work-areas button')]
        .find((button) => button.textContent?.trim() === area)!
        .click();
      await fixture.whenStable();
    }
    expect(root.querySelector('[data-recipe="mechanical-part"]')).toBe(recipe);
    expect(recipe.getAttribute('aria-pressed')).toBe('true');
    expect(runtime.command).not.toHaveBeenCalled();
    expect(world()).toEqual(before);
  });

  it('assigns and clears from the bag, swaps depleted slots and ignores cancelled drops', async () => {
    const view = editableView(world()!);
    view.opening!.bag.slots[0] = { item: 'recycler', quantity: 1 };
    view.inventory['recycler'] = 1;
    view.opening!.state.toolbar!.slots[1] = 'solar-panel';
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const bagItem = root.querySelector<HTMLButtonElement>('[data-bag-item="recycler"]')!;
    const empty = root.querySelector<HTMLButtonElement>('[data-slot="0"]')!;
    const depleted = root.querySelector<HTMLButtonElement>('[data-slot="1"]')!;
    expect(depleted.classList.contains('depleted')).toBe(true);
    bagItem.click();
    await fixture.whenStable();
    empty.click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'toolbar-assign',
      slot: 0,
      item: 'recycler',
    });
    expect(world()?.inventory).toEqual({ recycler: 1 });
    runtime.command.mockClear();
    const dataTransfer = new DataTransfer();
    depleted.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    depleted.dispatchEvent(new DragEvent('dragend', { dataTransfer, bubbles: true }));
    expect(runtime.command).not.toHaveBeenCalled();
    depleted.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    empty.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'toolbar-swap', from: 1, to: 0 });
    depleted.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    const clear = [...root.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.trim() === 'Clear assignment',
    )!;
    clear.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'toolbar-assign',
      slot: 1,
      item: null,
    });
    expect(world()).toEqual(view);
  });

  it('Shift-click assigns a placeable to the first empty toolbar slot and reports a full toolbar', async () => {
    const view = editableView(world()!);
    view.opening!.bag.slots[0] = { item: 'recycler', quantity: 2 };
    view.inventory['recycler'] = 2;
    view.opening!.state.toolbar!.slots[0] = 'solar-panel';
    view.opening!.state.toolbar!.slots[1] = 'wind-turbine';
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();

    const root = fixture.nativeElement as HTMLElement;
    const stack = root.querySelector<HTMLButtonElement>('[data-bag-item="recycler"]')!;

    const shiftClick = () => stack.dispatchEvent(new MouseEvent('click', { shiftKey: true }));

    shiftClick();
    expect(runtime.command).toHaveBeenCalledExactlyOnceWith({
      type: 'toolbar-assign',
      slot: 2,
      item: 'recycler',
      requireEmpty: true,
    });
    expect(world()?.inventory['recycler']).toBe(2);

    const full = editableView(world()!);
    full.opening!.state.toolbar!.slots.fill('solar-panel');
    world.set(full);
    await fixture.whenStable();
    shiftClick();
    await fixture.whenStable();
    expect(runtime.command).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.toolbar-dock [role="status"]')?.textContent).toContain(
      'The toolbar is full.',
    );
  });

  it('equips by dragging from the bag and unequips by dragging back', async () => {
    const view = editableView(world()!);
    view.opening!.bag.slots[0] = { item: 'prybar', quantity: 1 };
    view.inventory['prybar'] = 1;
    view.opening!.state.minifab.owned = true;
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const prybar = root.querySelector<HTMLButtonElement>('[data-bag-item="prybar"]')!;
    const tool = root.querySelector<HTMLButtonElement>('[data-equip-slot="tool"]')!;
    const minifab = root.querySelector<HTMLButtonElement>('[data-equip-slot="minifab"]')!;
    const bag = root.querySelector<HTMLElement>('.bag.interactive')!;
    const dataTransfer = new DataTransfer();
    prybar.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    tool.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'equip', item: 'prybar' });
    await fixture.whenStable();
    minifab.dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    bag.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'unequip', item: 'minifab' });
    expect(world()).toEqual(view);
  });

  it('carries a controller from the bag to the slot an item fits, and shows its buttons', async () => {
    // The narrow layout puts the toolbar behind a disclosure.
    const original = [innerWidth, innerHeight] as const;
    await browserPage.viewport(1280, 800);
    onTestFinished(() => browserPage.viewport(...original));
    runtime.activeController.set('dualsense');
    const view = editableView(world()!);
    view.opening!.bag.slots[0] = { item: 'prybar', quantity: 1 };
    view.opening!.bag.slots[1] = { item: 'recycler', quantity: 1 };
    view.inventory['prybar'] = view.inventory['recycler'] = 1;
    view.opening!.state.toolbar!.slots[0] = 'solar-panel';
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('.with-shoulders')?.textContent).toMatch(/L1[^]*R1/);
    root.querySelector<HTMLButtonElement>('[data-bag-item="prybar"]')!.click();
    await fixture.whenStable();
    const tool = root.querySelector<HTMLButtonElement>('[data-equip-slot="tool"]')!;
    expect(document.activeElement).toBe(tool);
    tool.click();
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'equip', item: 'prybar' });
    root.querySelector<HTMLButtonElement>('[data-bag-item="recycler"]')!.click();
    await fixture.whenStable();
    expect(document.activeElement?.getAttribute('data-slot')).toBe('1');
    const info = root.querySelector('.item-info')!;
    expect(info.textContent.replace(/\s+/g, ' ')).toContain('L2 + Cross to assign');
    expect(
      [...info.querySelectorAll('[data-input-icon]')].map((icon) =>
        icon.getAttribute('data-input-icon'),
      ),
    ).toEqual(['playstation.leftTrigger', 'playstation.south']);
  });

  it('takes a controller from a recipe to its craft button, when it can be pressed', async () => {
    const original = [innerWidth, innerHeight] as const;
    await browserPage.viewport(1280, 800);
    onTestFinished(() => browserPage.viewport(...original));
    const view = editableView(world()!);
    view.opening!.ledgers['improvised-tools'] = { consumed: {}, work: 6, unlocked: true };
    view.opening!.bag.slots[0] = { item: 'scrap', quantity: 20 };
    view.inventory['scrap'] = 20;
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const choose = async (recipe: string) => {
      const tile = root.querySelector<HTMLButtonElement>(`[data-recipe="${recipe}"]`)!;
      tile.focus();
      tile.click();
      await fixture.whenStable();
      return tile;
    };

    const mouse = await choose('scrap-prybar');
    expect(document.activeElement).toBe(mouse);
    runtime.activeController.set('dualsense');
    await choose('scrap-prybar');
    const craft = root.querySelector<HTMLButtonElement>('[data-craft-action]')!;
    expect(document.activeElement).toBe(craft);
    const back = craft.closest('[data-controller-return]')!.getAttribute('data-controller-return')!;
    expect(root.querySelector(back)).toBe(mouse);
    const locked = await choose('mechanical-part');
    expect(craft.disabled).toBe(true);
    expect(document.activeElement).toBe(locked);
  });

  it('winds from anywhere on the crafting tab with a controller, but not under a dialog', async () => {
    const original = [innerWidth, innerHeight] as const;
    await browserPage.viewport(1280, 800);
    onTestFinished(() => browserPage.viewport(...original));
    const view = editableView(world()!);
    view.opening!.state.minifab.owned = true;
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    document.body.append(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const turns = () => {
      runtime.command.mockClear();
      for (const [x, y] of [
        [0, 1],
        [1, 0],
        [0, -1],
      ])
        emit({
          context: 'ui',
          revision: 1,
          states: { wind: { kind: 'vector2', value: { x, y } } },
        });
      return runtime.command.mock.calls.length;
    };

    root.querySelector<HTMLElement>('[data-recipe="metal-plate"]')!.focus();
    expect(turns()).toBe(0);
    runtime.activeController.set('dualsense');
    await fixture.whenStable();
    expect(turns()).toBe(2);
    expect(
      root.querySelector('#winding-help [data-input-icon]')?.getAttribute('data-input-icon'),
    ).toBe('stick.right');
    const dialog = document.createElement('button');
    document.body.append(dialog);
    onTestFinished(() => dialog.remove());
    dialog.focus();
    expect(turns()).toBe(0);
    fixture.componentInstance.selectTab('research');
    await fixture.whenStable();
    expect(turns()).toBe(0);
  });

  it('prefills the recipe and keeps the primary actions reachable across viewport changes', async () => {
    const view = editableView(world()!);
    view.opening!.ledgers['material-recovery'] = { consumed: {}, work: 12, unlocked: true };
    view.opening!.bag.slots[0] = { item: 'scrap', quantity: 20 };
    view.inventory['scrap'] = 20;
    world.set(view);
    const original = [window.innerWidth, window.innerHeight] as const;
    const fixture = TestBed.createComponent(FieldKitComponent);
    try {
      await fixture.whenStable();
      fixture.componentInstance.navigate({ kind: 'craft', id: 'metal-plate', quantity: 5 });
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const kit = root.querySelector<HTMLElement>('#field-kit')!;
      const close = [...kit.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Close',
      )!;
      const action = root.querySelector<HTMLButtonElement>('[data-craft-action]')!;
      expect(root.querySelector('[data-recipe="metal-plate"]')?.getAttribute('aria-pressed')).toBe(
        'true',
      );
      expect(action.textContent?.trim()).toBe('Craft');
      const bag = root.querySelector<HTMLElement>('.bag.interactive')!;
      const cells = [...bag.querySelectorAll('li')];
      const toolbarSlot = root.querySelector<HTMLButtonElement>('.toolbar [data-slot]')!;
      let wideSlot = 0;
      for (const [width, height] of [
        [1920, 1080],
        [1366, 768],
        [1280, 720],
        [1024, 576],
        [390, 844],
        [640, 360],
      ]) {
        await browserPage.viewport(width, height);
        await fixture.whenStable();
        const frame = kit.getBoundingClientRect();
        expect(frame.width).toBeLessThan(width);
        expect(frame.height).toBeLessThan(height);
        for (const control of height > 480 ? [close, action] : [close]) {
          const bounds = control.getBoundingClientRect();
          expect(bounds.width).toBeGreaterThan(0);
          expect(bounds.top).toBeGreaterThanOrEqual(frame.top);
          expect(bounds.bottom).toBeLessThanOrEqual(frame.bottom);
        }
        if (width >= 1280) {
          const slot = cells[0].getBoundingClientRect();
          expect(cells).toHaveLength(24);
          expect(cells[5].getBoundingClientRect().top).toBe(slot.top);
          expect(cells[6].getBoundingClientRect().top).toBeGreaterThan(slot.top);
          expect(cells[23].getBoundingClientRect().right).toBeCloseTo(
            bag.getBoundingClientRect().right,
            0,
          );
          expect(
            cells[23].getBoundingClientRect().bottom,
            `${width}×${height}`,
          ).toBeLessThanOrEqual(
            kit.querySelector('#kit-inventory-work')!.getBoundingClientRect().bottom,
          );
          if (width === 1920) wideSlot = slot.width;
          if (width === 1280) expect(wideSlot).toBeGreaterThan(slot.width);
          const tool = toolbarSlot.getBoundingClientRect();
          expect(tool.height).toBeCloseTo(tool.width, 0);
        }
      }
      await browserPage.viewport(1920, 1080);
      const equipped = editableView(world()!);
      equipped.opening!.state.minifab.owned = true;
      world.set(equipped);
      await fixture.whenStable();
      const crank = root.querySelector<HTMLElement>('app-minifab-panel [data-winding]')!;
      const details = root.querySelector<HTMLElement>('app-minifab-panel .recipe-detail')!;
      const windingArea = details.querySelector<HTMLElement>('.minifab-power')!;
      for (const [width, height] of [
        [1920, 1080],
        [1366, 768],
        [1280, 720],
      ]) {
        await browserPage.viewport(width, height);
        await fixture.whenStable();
        const crankBounds = crank.getBoundingClientRect();
        const windingBounds = windingArea.getBoundingClientRect();
        // The crank sits in a fixed winding strip under the request button.
        expect(crankBounds.width).toBeGreaterThanOrEqual(112);
        expect(crankBounds.top).toBeGreaterThanOrEqual(windingBounds.top);
        expect(crankBounds.bottom, `${width}×${height}`).toBeLessThanOrEqual(windingBounds.bottom);
      }
      expect(runtime.command).not.toHaveBeenCalled();
    } finally {
      await browserPage.viewport(...original);
    }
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
    root.querySelector<HTMLButtonElement>('[data-recipe="metal-plate"]')!.focus();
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

  it('names the selected recipe in the MiniFab heading', async () => {
    const view = editableView(world()!);
    view.opening!.state.minifab.owned = true;
    world.set(view);
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const heading = root.querySelector<HTMLElement>('app-minifab-panel [data-craft-heading]')!;
    expect(heading.textContent?.trim()).toBe('Metal plate');
    root.querySelector<HTMLButtonElement>('[data-recipe="mechanical-part"]')!.click();
    await fixture.whenStable();
    expect(heading.textContent?.trim()).toBe('Mechanical part');
  });

  it('shows live MiniFab progress directly below the recipe duration on the Inventory tab', async () => {
    const original = [window.innerWidth, window.innerHeight] as const;
    try {
      await browserPage.viewport(1280, 720);
      const idle = editableView(world()!);
      idle.opening!.state.minifab.owned = true;
      world.set(idle);
      const fixture = TestBed.createComponent(FieldKitComponent);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const kit = root.querySelector<HTMLElement>('#field-kit')!;
      const panel = kit.querySelector<HTMLElement>('app-minifab-panel')!;
      const recipeDetails = panel.querySelector<HTMLElement>('.recipe-detail')!;
      const operation = 'progress[aria-label="MiniFab operation progress"]';
      // An idle MiniFab still shows its empty bar so nothing appears when work starts.
      expect(kit.querySelector<HTMLProgressElement>(operation)?.value).toBe(0);
      panel.querySelector<HTMLButtonElement>('[data-recipe="mechanical-part"]')!.click();
      await fixture.whenStable();

      const working = editableView(world()!);
      const mini = working.opening!.state.minifab;
      const plate = NEW_GAME_OPENING.recipes.find((recipe) => recipe.id === 'metal-plate')!;
      const duration = personalWorkSeconds(plate);
      mini.request = { recipe: 'mechanical-part', left: 7 };
      mini.job = { id: 'plate-run', recipe: plate.id, remaining: duration };
      mini.status = 'making';
      world.set(working);
      await fixture.whenStable();

      const preview = recipeDetails.querySelector('app-recipe-preview')!;
      const baseline = preview.querySelector('.duration')!;
      const materialPlan = recipeDetails.querySelector('app-material-plan')!;
      const progress = recipeDetails.querySelector<HTMLProgressElement>(operation)!;
      expect(baseline.textContent).toContain('2 s per unit at baseline');
      expect(kit.querySelector(`header ${operation}`)).toBeNull();
      expect(progress.checkVisibility()).toBe(true);
      const bounds = progress.getBoundingClientRect();
      expect(bounds.width).toBeGreaterThan(0);
      expect(bounds.top).toBeGreaterThanOrEqual(baseline.getBoundingClientRect().bottom);
      expect(bounds.bottom).toBeLessThanOrEqual(materialPlan.getBoundingClientRect().top);
      expect(progress.value).toBe(0);
      expect(panel.querySelector('#minifab-operation-status')?.textContent).toContain(
        'Making Metal plate precursor',
      );
      expect(panel.querySelector('#minifab-operation-status')?.textContent).toContain(
        '7 left in batch',
      );

      const advancing = editableView(world()!);
      advancing.opening!.state.minifab.job!.remaining = duration / 2;
      world.set(advancing);
      await fixture.whenStable();
      expect(progress.value).toBe(0.5);

      await browserPage.viewport(390, 844);
      const workAreas = [...kit.querySelectorAll<HTMLButtonElement>('.work-areas button')];
      workAreas.find((button) => button.textContent?.trim() === 'Recipes')!.click();
      await fixture.whenStable();
      expect(recipeDetails.checkVisibility()).toBe(false);
      expect(progress.checkVisibility()).toBe(false);
      workAreas.find((button) => button.textContent?.trim() === 'Recipe details')!.click();
      await fixture.whenStable();
      expect(recipeDetails.checkVisibility()).toBe(true);
      expect(recipeDetails.querySelector('.recipe-extras > details[open]')).toBeNull();
      expect(progress.checkVisibility()).toBe(true);
      expect((await axe.run(root)).violations).toEqual([]);

      kit.querySelector<HTMLButtonElement>('#research-tab')!.click();
      await fixture.whenStable();
      expect(progress.checkVisibility()).toBe(false);

      const waiting = editableView(world()!);
      waiting.opening!.state.minifab.job = null;
      waiting.opening!.state.minifab.status = 'output-full';
      world.set(waiting);
      kit.querySelector<HTMLButtonElement>('#inventory-tab')!.click();
      await fixture.whenStable();
      // Waiting keeps the bar in place, empty, with the reason beside it.
      expect(panel.querySelector<HTMLProgressElement>(operation)?.value).toBe(0);
      expect(panel.querySelector('#minifab-operation-status')?.textContent?.trim()).not.toBe('');
    } finally {
      await browserPage.viewport(...original);
    }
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
    const recipe = root.querySelector<HTMLButtonElement>('[data-recipe="mechanical-part"]')!;
    expect(recipe.getAttribute('aria-pressed')).toBe('true');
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
    fixture.componentInstance.workArea.set('inventory');
    await fixture.whenStable();
    fixture.componentInstance.workArea.set('craft');
    await fixture.whenStable();
    expect(root.querySelector('[data-recipe="mechanical-part"]')).toBe(recipe);
    const request = root.querySelector<HTMLButtonElement>('app-minifab-panel [data-craft-action]')!;
    expect(request.textContent?.trim()).toBe('Request from MiniFab');
    // Ctrl+Shift asks for 50, capped at one output stack.
    request.dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: true, shiftKey: true }),
    );
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'minifab',
      recipe: 'mechanical-part',
      quantity: 50,
    });
    request.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'minifab',
      recipe: 'mechanical-part',
      quantity: 10,
    });
    root.querySelector<HTMLButtonElement>('.retained-handcraft button')!.click();
    expect(runtime.requestWorkExit).toHaveBeenCalled();
    expect(runtime.command).toHaveBeenLastCalledWith({ type: 'handcraft-ui', visible: false });
    expect(world()).toEqual(idle);
  });

  it('keeps Cancel beside the MiniFab request button and enables it only when it can act', async () => {
    const original = [window.innerWidth, window.innerHeight] as const;
    try {
      await browserPage.viewport(1280, 720);
      const idle = editableView(world()!);
      idle.opening!.state.minifab.owned = true;
      world.set(idle);
      const fixture = TestBed.createComponent(FieldKitComponent);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const panel = root.querySelector<HTMLElement>('app-minifab-panel')!;
      const request = panel.querySelector<HTMLButtonElement>('[data-craft-action]')!;
      const cancel = panel.querySelector<HTMLButtonElement>('[data-craft-cancel]')!;
      expect(cancel.closest('details')).toBeNull();
      expect(cancel.textContent?.trim()).toBe('Cancel request');
      expect(cancel.disabled).toBe(true);
      const box = cancel.getBoundingClientRect();
      const requestBox = request.getBoundingClientRect();
      expect(box.top).toBeCloseTo(requestBox.top, 0);
      expect(box.left).toBeGreaterThanOrEqual(requestBox.right);
      expect(box.left - requestBox.right).toBeLessThan(16);

      const working = editableView(world()!);
      working.opening!.state.minifab.request = { recipe: 'metal-plate', left: 3 };
      working.opening!.state.minifab.status = 'requested';
      world.set(working);
      await fixture.whenStable();
      expect(cancel.disabled).toBe(false);
      expect(request.disabled).toBe(true);
      expect(cancel.getBoundingClientRect()).toEqual(box);
      cancel.click();
      expect(runtime.command).toHaveBeenLastCalledWith({
        type: 'minifab',
        recipe: null,
        quantity: 0,
      });

      // A full bag leaves items in the buffers; the same button then returns them.
      const retained = editableView(world()!);
      retained.opening!.state.minifab.request = null;
      retained.opening!.state.minifab.input = [{ item: 'scrap', quantity: 2 }];
      retained.opening!.state.minifab.status = 'cancelled-retained';
      world.set(retained);
      await fixture.whenStable();
      expect(cancel.disabled).toBe(false);
      expect(cancel.textContent?.trim()).toBe('Return items');
      expect(cancel.getBoundingClientRect()).toEqual(box);
      expect((await axe.run(root)).violations).toEqual([]);
    } finally {
      await browserPage.viewport(...original);
    }
  });

  it('supports tab keys and reserves work geometry through craft start/completion', async () => {
    const fixture = TestBed.createComponent(FieldKitComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const kit = root.querySelector<HTMLElement>('#field-kit')!;
    const before = kit.getBoundingClientRect();
    const action = root.querySelector<HTMLButtonElement>('[data-craft-action]')!;
    const actionBox = action.getBoundingClientRect();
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
    expect(action.getBoundingClientRect().toJSON()).toEqual(actionBox.toJSON());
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
    expect(action.getBoundingClientRect().toJSON()).toEqual(actionBox.toJSON());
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
    ].find((button) => button.textContent?.trim() === 'Recipe details')!;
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
    for (const technology of NEW_GAME_OPENING.technologies.filter((entry) =>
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
      NEW_GAME_OPENING.technologies.find((technology) => technology.id === 'sorting-logistics')!
        .name,
    );
    const toggle = root.querySelector<HTMLButtonElement>('.guide-toggle')!;
    toggle.click();
    await fixture.whenStable();
    // Collapsing keeps the objective title visible and hides only its details.
    expect(root.querySelector('#objective-copy')!.classList).toContain('collapsed');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(root.querySelector('[data-objective-title]')).not.toBeNull();
    toggle.click();
    await fixture.whenStable();
    expect(root.querySelector('#objective-copy')!.classList).not.toContain('collapsed');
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
