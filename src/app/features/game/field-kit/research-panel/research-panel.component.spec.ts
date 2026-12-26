import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import axe from 'axe-core';
import { NEW_GAME_OPENING } from '@content/opening';
import type { ControllerType } from '@contracts/input';
import { Simulation } from '@simulation/simulation';
import { editableView } from '../../../../../testing/editable-view';
import { GameRuntimeService } from '../../game-runtime.service';
import { ResearchPanelComponent } from './research-panel.component';
import { TechnologyTreeComponent } from './technology-tree/technology-tree.component';

describe('Technology tree', () => {
  function setup() {
    const simulation = new Simulation({
      version: 1,
      id: 'tree-test',
      grid: { origin: { x: 0, z: 0 }, columns: 4, rows: 4, metresPerCell: 2 },
      terrain: Array<string>(16).fill('soil'),
      spawn: { x: 1, y: 0, z: 1 },
      deposits: [],
      blockers: [],
    });
    const world = signal(simulation.view);
    simulation.dispose();
    const command = vi.fn();
    const activeController = signal<ControllerType | null>(null);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: GameRuntimeService,
          useValue: { world, command, restoreRevision: signal(0), activeController },
        },
      ],
    });
    const fixture = TestBed.createComponent(ResearchPanelComponent);
    const root = fixture.nativeElement as HTMLElement;
    root.style.width = '960px';
    root.style.height = '700px';
    return { fixture, root, world, command, activeController };
  }

  it('gives the graph most of the research workspace even with a full queue', async () => {
    const { fixture, root, world } = setup();
    await fixture.whenStable();
    const viewport = root.querySelector<HTMLElement>('.tree-viewport')!;
    const initial = viewport.getBoundingClientRect();
    expect(initial.width).toBeGreaterThan(root.clientWidth * 0.65);
    expect(initial.height).toBeGreaterThan(root.clientHeight * 0.7);
    const strip = root
      .querySelector<HTMLElement>('.research-queue')!
      .getBoundingClientRect().height;
    const queued = editableView(world());
    queued.opening!.state.researchQueue = NEW_GAME_OPENING.technologies.map(
      (technology) => technology.id,
    );
    world.set(queued);
    await fixture.whenStable();
    expect(viewport.getBoundingClientRect().height).toBe(initial.height);
    // A long queue scrolls sideways inside its fixed strip.
    const queue = root.querySelector<HTMLElement>('.queue-tiles')!;
    expect(queue.scrollWidth).toBeGreaterThan(queue.clientWidth);
    expect(root.querySelector<HTMLElement>('.research-queue')!.getBoundingClientRect().height).toBe(
      strip,
    );
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('zooms around the pointer, fits the graph and restores readable scale without changing selection', async () => {
    const { fixture, root } = setup();
    await fixture.whenStable();
    const tree = fixture.debugElement.query(By.directive(TechnologyTreeComponent))
      .componentInstance as TechnologyTreeComponent;
    const viewport = root.querySelector<HTMLElement>('.tree-viewport')!;
    const selected = fixture.componentInstance.selectedId();
    const width = root.querySelector<HTMLElement>('.tech-tree')!.getBoundingClientRect().width;
    root.querySelector<HTMLButtonElement>('[aria-label="Zoom out"]')!.click();
    await fixture.whenStable();
    expect(tree.zoom()).toBe(0.8);
    expect(
      root.querySelector<HTMLElement>('.tech-tree')!.getBoundingClientRect().width,
    ).toBeCloseTo(width * 0.8, 1);
    const bounds = viewport.getBoundingClientRect(),
      x = viewport.clientWidth / 2,
      y = viewport.clientHeight / 2;
    const point = {
      x: (viewport.scrollLeft + x) / tree.zoom(),
      y: (viewport.scrollTop + y) / tree.zoom(),
    };
    const wheel = new WheelEvent('wheel', {
      deltaY: -80,
      clientX: bounds.left + viewport.clientLeft + x,
      clientY: bounds.top + viewport.clientTop + y,
      bubbles: true,
      cancelable: true,
    });
    viewport.dispatchEvent(wheel);
    await fixture.whenStable();
    expect(wheel.defaultPrevented).toBe(true);
    expect(tree.zoom()).toBeGreaterThan(0.8);
    expect(Math.abs((viewport.scrollTop + y) / tree.zoom() - point.y)).toBeLessThan(2);
    tree.fit();
    await fixture.whenStable();
    const space = root.querySelector<HTMLElement>('.tree-space')!;
    expect(space.offsetWidth).toBeLessThanOrEqual(viewport.clientWidth + 1);
    expect(space.offsetHeight).toBeLessThanOrEqual(viewport.clientHeight + 1);
    tree.resetZoom();
    await fixture.whenStable();
    expect(tree.zoom()).toBe(1);
    expect(fixture.componentInstance.selectedId()).toBe(selected);
  });

  it('pans by dragging a node, suppresses its pointer click and releases drag handlers on completion/destruction', async () => {
    const { fixture, root } = setup();
    await fixture.whenStable();
    const viewport = root.querySelector<HTMLElement>('.tree-viewport')!;
    const recovery = root.querySelector<HTMLButtonElement>(
      '[data-technology="material-recovery"]',
    )!;
    vi.spyOn(viewport, 'setPointerCapture').mockImplementation(() => undefined);
    viewport.scrollLeft = 100;
    viewport.scrollTop = 100;
    recovery.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 4,
        pointerType: 'mouse',
        button: 0,
        clientX: 200,
        clientY: 200,
        bubbles: true,
      }),
    );
    document.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 4,
        clientX: 120,
        clientY: 160,
        cancelable: true,
      }),
    );
    expect(viewport.scrollLeft).toBe(180);
    expect(viewport.scrollTop).toBe(140);
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 4 }));
    recovery.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.selectedId()).toBeNull();
    document.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 4, clientX: 20, clientY: 20 }),
    );
    expect(viewport.scrollLeft).toBe(180);
    recovery.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.selectedId()).toBe('material-recovery');
    // Selection uses the coral face, as recipe tiles do.
    expect(getComputedStyle(recovery).backgroundColor).toBe('rgb(240, 138, 101)');
    viewport.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 6,
        pointerType: 'mouse',
        button: 0,
        clientX: 200,
        clientY: 200,
        bubbles: true,
      }),
    );
    document.dispatchEvent(
      new PointerEvent('pointermove', {
        pointerId: 6,
        clientX: 160,
        clientY: 170,
        cancelable: true,
      }),
    );
    document.dispatchEvent(new PointerEvent('pointerup', { pointerId: 6 }));
    viewport.dispatchEvent(new MouseEvent('click', { detail: 1, bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.selectedId()).toBe('material-recovery');
    const graph = viewport.querySelector<HTMLElement>('.tech-tree')!;
    graph.click();
    expect(fixture.componentInstance.selectedId()).toBeNull();
    viewport.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 5,
        pointerType: 'mouse',
        button: 0,
        clientX: 200,
        clientY: 200,
        bubbles: true,
      }),
    );
    fixture.destroy();
    const left = viewport.scrollLeft;
    document.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 5, clientX: 20, clientY: 20 }),
    );
    expect(viewport.scrollLeft).toBe(left);
  });

  it('renders every prerequisite, selects locked tech and gates queuing independently of inputs/history', async () => {
    const { fixture, root, world, command } = setup();
    await fixture.whenStable();
    expect(root.querySelectorAll('[data-technology]')).toHaveLength(
      NEW_GAME_OPENING.technologies.length,
    );
    expect(root.querySelectorAll('[data-prerequisite]')).toHaveLength(
      NEW_GAME_OPENING.technologies.reduce((n, technology) => n + technology.requires.length, 0),
    );
    for (const technology of NEW_GAME_OPENING.technologies)
      for (const prerequisite of technology.requires)
        expect(
          root.querySelector(
            `[data-prerequisite="${prerequisite}"][data-dependent="${technology.id}"]`,
          ),
        ).not.toBeNull();
    const tool = root.querySelector<HTMLButtonElement>('[data-technology="improvised-tools"]')!;
    const recovery = root.querySelector<HTMLButtonElement>(
      '[data-technology="material-recovery"]',
    )!;
    expect(tool.classList.contains('available')).toBe(true);
    expect(recovery.classList.contains('locked')).toBe(true);
    recovery.click();
    await fixture.whenStable();
    expect(
      root.querySelector('.technology [aria-label="Outstanding prerequisites"]')!.textContent,
    ).toBeDefined();
    expect(root.querySelector('[aria-label="Select Improvised tools"]')).not.toBeNull();
    expect(tool.classList.contains('frontier')).toBe(true);
    expect(root.querySelector<HTMLButtonElement>('[data-research-action]')!.disabled).toBe(true);
    fixture.componentInstance.queueCommand({
      type: 'research-queue',
      action: 'add',
      technology: 'material-recovery',
    });
    expect(command).not.toHaveBeenCalled();
    const positions = [...root.querySelectorAll<HTMLElement>('[data-technology]')].map((node) => [
      node.style.left,
      node.style.top,
    ]);
    const updated = editableView(world());
    updated.opening!.ledgers['improvised-tools'] = {
      consumed: { scrap: 4 },
      work: 6,
      unlocked: true,
    };
    world.set(updated);
    await fixture.whenStable();
    expect(tool.classList.contains('researched')).toBe(true);
    expect(recovery.classList.contains('available')).toBe(true);
    const queue = root.querySelector<HTMLButtonElement>('[data-research-action]')!;
    expect(queue.disabled).toBe(false); // Empty bag and zero extraction history still permit queuing.
    queue.click();
    expect(command).toHaveBeenCalledExactlyOnceWith({
      type: 'research-queue',
      action: 'add',
      technology: 'material-recovery',
    });
    tool.click();
    await fixture.whenStable();
    expect(tool.getAttribute('aria-pressed')).toBe('true');
    expect(getComputedStyle(tool).backgroundColor).toBe('rgb(240, 138, 101)');
    // Researched and locked technologies sit on the steel face with their state icon.
    expect(getComputedStyle(recovery).backgroundColor).toBe('rgb(241, 225, 189)');
    expect(tool.querySelector('.tech-state')!.getAttribute('src')).toContain('hud-clear-ok.svg');
    expect(world()).toEqual(updated);
    expect(
      [...root.querySelectorAll<HTMLElement>('[data-technology]')].map((node) => [
        node.style.left,
        node.style.top,
      ]),
    ).toEqual(positions);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('reveals keyboard-focused nodes and retains selection while active/queued badges update', async () => {
    const { fixture, root, world } = setup();
    await fixture.whenStable();
    const first = root.querySelector<HTMLButtonElement>('[data-technology="improvised-tools"]')!;
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }),
    );
    const last = root.querySelector<HTMLButtonElement>('[data-technology="pollution-mitigation"]')!;
    expect(document.activeElement).toBe(last);
    expect(root.querySelector('.tree-viewport')!.scrollLeft).toBeGreaterThan(0);
    last.click();
    await fixture.whenStable();
    const updated = editableView(world());
    updated.opening!.state.researchQueue = ['improvised-tools'];
    world.set(updated);
    await fixture.whenStable();
    expect(fixture.componentInstance.selectedId()).toBe('pollution-mitigation');
    expect(first.querySelector('.queue-badge')!.textContent?.trim()).toBe('1');
    expect(first.textContent).toContain('waiting 1');
    expect(first.classList.contains('available')).toBe(true);
    last.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }),
    );
    expect(document.activeElement).toBe(first);
    root.style.width = '350px';
    await fixture.whenStable();
    expect((await axe.run(root)).violations).toEqual([]);
  });
  it('opens the detail drawer only on selection and reorders the queue by drag or keyboard', async () => {
    const { fixture, root, world, command } = setup();
    const view = editableView(world());
    for (const technology of NEW_GAME_OPENING.technologies.slice(0, 2))
      view.opening!.ledgers[technology.id] = {
        consumed: {},
        work: technology.seconds,
        unlocked: true,
      };
    view.opening!.state.researchQueue = ['mechanical-assembly', 'electrical-assembly'];
    world.set(view);
    await fixture.whenStable();
    const drawer = root.querySelector<HTMLElement>('#technology-details')!;
    const viewport = root.querySelector<HTMLElement>('.tree-viewport')!.getBoundingClientRect();
    const strip = root.querySelector<HTMLElement>('.research-queue')!.getBoundingClientRect();
    expect(drawer.checkVisibility()).toBe(false);

    const tiles = () => [...root.querySelectorAll<HTMLButtonElement>('[data-queue-tile]')];

    expect(tiles().map((tile) => tile.dataset['queueTile'])).toEqual([
      'mechanical-assembly',
      'electrical-assembly',
    ]);
    // A queue tile selects its technology; the drawer overlays the tree without moving it.
    tiles()[1].click();
    await fixture.whenStable();
    expect(drawer.checkVisibility()).toBe(true);
    expect(drawer.textContent).toContain('Electrical assembly');
    expect(root.querySelector<HTMLElement>('.tree-viewport')!.getBoundingClientRect()).toEqual(
      viewport,
    );
    expect(root.querySelector<HTMLElement>('.research-queue')!.getBoundingClientRect()).toEqual(
      strip,
    );
    tiles()[1].dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
    );
    expect(command).toHaveBeenLastCalledWith({
      type: 'research-queue',
      action: 'move',
      technology: 'electrical-assembly',
      index: 0,
    });
    command.mockClear();
    const dataTransfer = new DataTransfer();
    tiles()[0].dispatchEvent(new DragEvent('dragstart', { dataTransfer, bubbles: true }));
    const end = root.querySelector<HTMLElement>('.queue-end')!;
    const over = new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true });
    end.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    end.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    expect(command).toHaveBeenCalledExactlyOnceWith({
      type: 'research-queue',
      action: 'move',
      technology: 'mechanical-assembly',
      index: 1,
    });
    command.mockClear();
    tiles()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }));
    expect(command).toHaveBeenCalledExactlyOnceWith({
      type: 'research-queue',
      action: 'remove',
      technology: 'mechanical-assembly',
    });
    root.querySelector<HTMLButtonElement>('[aria-label="Close technology details"]')!.click();
    await fixture.whenStable();
    expect(drawer.checkVisibility()).toBe(false);
    const toggle = root.querySelector<HTMLButtonElement>('.field-toggle')!;
    toggle.click();
    expect(command).toHaveBeenLastCalledWith({
      type: 'research',
      enabled: !view.opening!.state.fieldEnabled,
    });
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('takes a controller to the queue button, and back to where the details were opened', async () => {
    const { fixture, root, world, command, activeController } = setup();
    activeController.set('dualsense');
    await fixture.whenStable();

    const button = (selector: string) => root.querySelector<HTMLButtonElement>(selector)!;

    const tool = button('[data-technology="improvised-tools"]');

    const choose = async (element: HTMLElement) => {
      element.focus();
      element.click();
      await fixture.whenStable();
    };

    await choose(tool);
    expect(document.activeElement).toBe(button('[aria-label="Queue Improvised tools"]'));
    await choose(document.activeElement as HTMLElement);
    expect(command).toHaveBeenCalledExactlyOnceWith({
      type: 'research-queue',
      action: 'add',
      technology: 'improvised-tools',
    });
    // The focus waits in the details, not in the queue, so Back leads to the tree.
    expect(root.querySelector('#technology-details')!.contains(document.activeElement)).toBe(true);
    await choose(button('[data-controller-back]'));
    expect(fixture.componentInstance.selectedId()).toBeNull();
    expect(document.activeElement).toBe(tool);

    // A locked technology leads to what has to be researched first.
    await choose(button('[data-technology="material-recovery"]'));
    expect(document.activeElement).toBe(button('[aria-label="Select Improvised tools"]'));
    await choose(document.activeElement as HTMLElement);
    expect(document.activeElement).toBe(button('[aria-label="Queue Improvised tools"]'));

    const queued = editableView(world());
    queued.opening!.state.researchQueue = ['improvised-tools', 'material-recovery'];
    world.set(queued);
    await fixture.whenStable();
    const tile = button('[data-queue-tile="improvised-tools"]');
    await choose(tile);
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Remove Improvised tools from queue',
    );
    // Removing it would remove what depends on it, so the safe answer is held first.
    await choose(document.activeElement as HTMLElement);
    expect(document.activeElement?.textContent?.trim()).toBe('Keep queue');
    await choose(document.activeElement as HTMLElement);
    expect(document.activeElement?.getAttribute('data-research-action')).toBe('');
    await choose(button('[data-controller-back]'));
    expect(document.activeElement).toBe(tile);
  });

  it('leaves the focus on the tree for a mouse or keyboard', async () => {
    const { fixture, root } = setup();
    await fixture.whenStable();
    const tool = root.querySelector<HTMLButtonElement>('[data-technology="improvised-tools"]')!;
    tool.focus();
    tool.click();
    await fixture.whenStable();
    expect(document.activeElement).toBe(tool);
  });
});
