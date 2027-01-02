import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { Dialog } from '@angular/cdk/dialog';
import axe from 'axe-core';
import { EMPTY } from 'rxjs';
import { page, userEvent } from 'vitest/browser';
import type { WorldView } from '@contracts/world';
import type { Inspection } from '@contracts/simulation';
import { Simulation } from '@simulation/simulation';
import { OPENING_TECHNOLOGIES } from '@content/opening';
import { newMachine } from '@simulation/factory';
import { MachineInspectionComponent } from './machine-inspection.component';
import { GameRuntimeService } from '../game-runtime.service';
import { FactoryProblemsService } from '../factory-problems/factory-problems.service';
import { FieldKitComponent } from '../field-kit/field-kit.component';
import { UiService } from '../../ui/ui.service';
import { editableView } from '../../../../testing/editable-view';
import { RECYCLER_OUTCOMES } from '@content/factory';
import { emptyTransport } from '@content/transport';
import {
  isExtractor,
  type FactoryJob,
  type MachineData,
  type MachineKind,
} from '@contracts/factory';

describe('Factory controls', () => {
  const definition = {
    version: 1 as const,
    id: 'factory-ui',
    grid: { origin: { x: 0, z: 0 }, columns: 10, rows: 10, metresPerCell: 2 },
    terrain: Array<string>(100).fill('soil'),
    spawn: { x: 1, y: 0, z: 1 },
    deposits: [],
    blockers: [],
  };
  const world = signal<WorldView | null>(null),
    inspection = signal<Inspection | null>(null),
    selected = signal<string | null>(null);
  const runtime = {
    world,
    locatedMachine: signal<string | null>(null),
    locateMachine: vi.fn(),
    machineDistance: () => null,
    machineOnScreen: () => true,
    inspectionOutOfReach: signal(false),
    inspection,
    selectedEntityId: selected,
    selection: signal(null),
    requestWorkExit: vi.fn((fn: () => void) => fn()),
    command: vi.fn(() => ({ status: 'queued' as const, sequence: 1, generation: 1 })),
    machineInspectionId: selected,
    closeMachineInspection: vi.fn(() => selected.set(null)),
    errorMessage: signal(null),
    fieldKitOpen: signal(false),
    workExitWarning: signal(false),
    resolveWorkExit: vi.fn<(cancel: boolean) => void>(() => runtime.workExitWarning.set(false)),
    toolbar: () => world()?.opening?.state.toolbar,
    setUiFocused: vi.fn(),
    isReady: () => false,
    events$: EMPTY,
  };
  beforeEach(() => {
    const sim = new Simulation(definition),
      view = editableView(sim.view);
    sim.dispose();
    view.inventory = { recycler: 1, scrap: 100 };
    view.opening!.bag.slots[0] = { item: 'scrap', quantity: 100 };
    view.opening!.ledgers['mixed-recycling'] = { unlocked: true, work: 45, consumed: {} };
    world.set(view);
    inspection.set(null);
    selected.set(null);
    runtime.inspectionOutOfReach.set(false);
    runtime.fieldKitOpen.set(false);
    runtime.workExitWarning.set(false);
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      imports: [MachineInspectionComponent],
      providers: [
        UiService,
        { provide: GameRuntimeService, useValue: runtime },
        FactoryProblemsService,
      ],
    });
  });

  function inspectMachine(kind: MachineKind, overrides: Partial<MachineData> = {}): void {
    const view = editableView(world()!);
    const building = {
      id: 'advice-machine',
      buildingId: kind,
      position: { x: 3, y: 0, z: 1 },
      cell: { column: 1, row: 0 },
      footprint: { width: 1, depth: 1 },
      rotation: 0 as const,
    };
    view.buildings = [building];
    world.set(view);
    selected.set(building.id);
    inspection.set({
      id: building.id,
      tick: view.tick,
      entity: {
        id: building.id,
        kind: 'building',
        building,
        machine: { ...newMachine(kind, building.id, null), ...overrides },
      },
    });
  }

  it.each(['solar-panel', 'wind-turbine'] as const)(
    'describes healthy idle %s generation without asking for a recipe',
    async (kind) => {
      inspectMachine(kind);
      const before = structuredClone(inspection());
      const fixture = TestBed.createComponent(MachineInspectionComponent);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const advice = root.querySelector('[data-machine-advice]')!;
      expect(advice.textContent).toContain('generation');
      expect(advice.textContent).not.toMatch(/recipe|input count/);
      expect(root.querySelector('app-machine-buffer-transfer')).toBeNull();
      expect(root.querySelector('.power-readout')).toBeNull();
      expect(root.textContent).toContain('Disable machine');
      // Wiring and deconstruction happen in the 3D world, so the inspector has no controls for them.
      expect(root.textContent).not.toMatch(/Wired power|Disconnect|Dismantle|Full recovery/);
      expect(runtime.command).not.toHaveBeenCalled();
      expect(inspection()).toEqual(before);
    },
  );

  it('updates lab recovery advice as the shared queue becomes available and supplied', async () => {
    const machine = newMachine('laboratory', 'advice-machine', null);
    machine.status = 'missing-input';
    machine.input.slots[0] = { item: 'scrap', quantity: 8 };
    inspectMachine('laboratory', machine);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const advice = () => root.querySelector('[data-machine-advice]')!.textContent!;

    expect(advice()).toContain('Queue a technology');
    expect(root.querySelector('[aria-label="Machine input slots"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Machine output slots"]')).toBeNull();
    expect(root.textContent).not.toContain('Collect all output');
    expect(advice()).not.toContain('Load the recipe');

    const view = editableView(world()!);
    view.opening!.state.researchQueue = ['material-recovery'];
    world.set(view);
    await fixture.whenStable();
    expect(advice()).toContain('prerequisite');

    view.opening!.ledgers['improvised-tools'] = { unlocked: true, work: 6, consumed: { scrap: 4 } };
    world.set(editableView(view));
    await fixture.whenStable();
    expect(advice()).toContain('lab’s input buffer');

    inspectMachine('laboratory', { ...machine, status: 'working' });
    await fixture.whenStable();
    expect(advice()).toContain('shared Research queue');
    expect((await axe.run(root)).violations).toEqual([]);
    expect(runtime.command).not.toHaveBeenCalled();
  });

  it('shows all 24 depot stacks in a grid as compact as the bag', async () => {
    const machine = newMachine('depot-storage', 'advice-machine', null);
    machine.input.slots[23] = { item: 'plate', quantity: 7 };
    inspectMachine('depot-storage', machine);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    root.style.width = '1000px';
    const slots = root.querySelector('[aria-label="Storage slots"]')!;
    expect(slots.textContent).toContain('Metal plate');
    const cells = [...slots.children].map((slot) => slot.getBoundingClientRect());
    expect(cells).toHaveLength(24);
    expect(new Set(cells.map(({ top }) => Math.round(top))).size).toBe(4);
    expect((await axe.run(root)).violations).toEqual([]);
    root.remove();
  });

  it('shows a single accessible item storage inventory and lets the player pause transfers', async () => {
    const machine = newMachine('item-storage', 'advice-machine', null);
    machine.input.slots[0] = { item: 'wire', quantity: 3 };
    inspectMachine('item-storage', machine);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelectorAll('app-inventory-slots')).toHaveLength(2);
    expect(root.querySelector('[aria-label="Storage slots"]')).not.toBeNull();
    expect(root.querySelector('[aria-label="Storage slots"]')?.textContent).toContain(
      'Recovered wire',
    );
    expect(root.querySelector('img[src$="/item-storage.webp"]')).not.toBeNull();
    const pause = [...root.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Pause transfers',
    )!;
    pause.click();
    expect(runtime.command).toHaveBeenCalledWith({
      type: 'factory-configure',
      target: 'advice-machine',
      enabled: false,
      recipe: null,
    });
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it.each(['greenhouse', 'heated-greenhouse', 'glasshouse', 'water-treatment'] as const)(
    'directs a starved %s to piped water instead of bag ingredients',
    async (kind) => {
      inspectMachine(kind, { status: 'missing-input' });
      const fixture = TestBed.createComponent(MachineInspectionComponent);
      await fixture.whenStable();
      const advice = (fixture.nativeElement as HTMLElement).querySelector('[data-machine-advice]')!;
      expect(advice.textContent).toContain('water');
      expect(advice.textContent).not.toMatch(/recipe|bag/);
    },
  );

  it('asks an unconfigured fabricator to select a recipe before loading inputs', async () => {
    inspectMachine('basic-fabricator', { status: 'missing-input' });
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('[data-machine-advice]')!.textContent).toContain(
      'Choose a researched recipe',
    );
    inspectMachine('basic-fabricator', { status: 'missing-input', recipe: 'metal-plate' });
    await fixture.whenStable();
    expect(root.querySelector('[data-machine-advice]')!.textContent).toContain(
      'required materials',
    );
  });

  it('keeps disable, power and water-buffer recovery ahead of normal equipment advice', async () => {
    inspectMachine('water-pump', { status: 'blocked' });
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const advice = () => root.querySelector('[data-machine-advice]')!.textContent!;

    expect(advice()).toContain('downstream water buffers');
    expect(root.querySelector('app-machine-buffer-transfer')).toBeNull();
    expect(root.querySelector('[data-fluid-buffer]')).not.toBeNull();
    expect(root.textContent).not.toMatch(/Fuel remaining|Stored energy/);
    inspectMachine('water-pump', { status: 'no-power' });
    await fixture.whenStable();
    expect(advice()).toContain('power connections');
    inspectMachine('water-pump', { enabled: false, status: 'disabled' });
    await fixture.whenStable();
    expect(advice()).toContain('Enable this machine');
    expect(runtime.command).not.toHaveBeenCalled();
  });

  it.each([
    { kind: 'battery', text: 'stores surplus generation' },
    { kind: 'pipe', text: 'facing water ports' },
  ] as const)(
    'explains passive $kind operation without manufacturing instructions',
    async ({ kind, text }) => {
      inspectMachine(kind);
      const fixture = TestBed.createComponent(MachineInspectionComponent);
      await fixture.whenStable();
      const advice = (fixture.nativeElement as HTMLElement).querySelector('[data-machine-advice]')!;
      expect(advice.textContent).toContain(text);
      expect(advice.textContent).not.toMatch(/recipe|input count/);
    },
  );

  it('opens a pylon beside the world with its network and no switch', async () => {
    inspectMachine('power-pylon');
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.classList.contains('sw-side-panel')).toBe(true);
    expect(root.querySelector('.toggle')).toBeNull();
    expect(root.querySelector('[data-machine-status]')?.textContent).toContain('Not connected');
    expect(root.querySelector('[data-machine-advice]')?.textContent).toContain('40 metres');
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('leads with a status header naming the reason, the wired network and its power draw', async () => {
    inspectMachine('recycler', { status: 'blocked', requested: 120, allocated: 60 });
    const view = editableView(world()!);
    view.factory = {
      ...view.factory!,
      networks: [
        {
          id: 'solar-a',
          members: ['advice-machine', 'solar-a'],
          sources: { 'solar-panel': 1 },
          available: 60,
          requested: 120,
          used: 60,
          curtailed: 0,
          stored: 0,
          capacity: 0,
        },
      ],
    };
    world.set(view);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const badge = root.querySelector('[data-machine-status]')!;
    expect(badge.textContent).toContain('Output blocked');
    expect(badge.textContent).toContain('· output full');
    expect(badge.querySelector('img')?.getAttribute('src')).toContain('hud-alert.svg');
    const power = root.querySelector('[data-machine-power]')!;
    expect(power.textContent).toContain('Power · Network 1');
    expect(power.textContent).toContain('60 / 120 W');
    expect(power.querySelector('progress')!.value).toBe(60);
    expect(
      root.querySelector('app-inspection-status')?.nextElementSibling?.matches('.local-buffers'),
    ).toBe(true);
    expect(root.classList.contains('sw-side-panel')).toBe(false);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  describe('rates per minute', () => {
    /** The amounts and rates shown for each item, in order. */
    const rates = (root: HTMLElement) =>
      [...root.querySelectorAll<HTMLElement>('app-machine-rates [data-rate]')].map((entry) =>
        [
          entry.dataset['rate'],
          ...[...entry.querySelector('.amounts')!.children].map((part) => part.textContent),
        ].join(' '),
      );

    const spoken = (root: HTMLElement) =>
      root.querySelector('app-machine-rates > .sw-visually-hidden')!.textContent;

    async function open(kind: MachineKind, overrides: Partial<MachineData> = {}) {
      inspectMachine(kind, overrides);
      const fixture = TestBed.createComponent(MachineInspectionComponent);
      await fixture.whenStable();
      return { fixture, root: fixture.nativeElement as HTMLElement };
    }

    it('states only a recycler’s steady rates, whatever batch is running', async () => {
      const { fixture, root } = await open('recycler');
      const idle = rates(root);
      expect(idle).toEqual([
        'scrap 60/min',
        expect.stringMatching(/^plate [\d.]+\/min$/),
        expect.stringMatching(/^wire [\d.]+\/min$/),
        'scrap 12/min',
      ]);
      expect(spoken(root)).toMatch(/^Uses 60 Mixed scrap a minute\. Makes /);
      inspectMachine('recycler', {
        status: 'working',
        job: {
          recipe: 'recycle-scrap',
          remaining: 4,
          inputs: [{ item: 'scrap', quantity: 8 }],
          outputs: [{ item: 'plate', quantity: 4 }],
          outputCommitted: false,
        },
      });
      await fixture.whenStable();
      expect(rates(root)).toEqual(idle);
    });

    it.each([
      ['extractor', 120],
      ['deep-extractor', 240],
    ] as const)('states the output of an %s and slows it with the land', async (kind, full) => {
      const job: FactoryJob = {
        recipe: 'extract-scrap',
        remaining: 1,
        inputs: [],
        outputs: [{ item: 'coal', quantity: 4 }],
        outputCommitted: false,
      };
      const view = editableView(world()!);
      view.deposits = [
        {
          id: 'seam',
          kind: 'coal',
          quantity: 100,
          position: { x: 3, y: 0, z: 1 },
          footprint: { width: 1, depth: 1 },
          rotation: 0,
        },
      ];
      world.set(view);
      const { fixture, root } = await open(kind, { deposit: 'seam', job });
      expect(rates(root)).toEqual([`coal 4 ${full}/min`]);
      inspectMachine(kind, { deposit: 'seam', job: { ...job, flow: 0.4 } });
      await fixture.whenStable();
      expect(rates(root)).toEqual([`coal 4 ${full * 0.4}/min`]);
    });

    it('states a fabricator’s chosen recipe, and the other choices in their tooltips', async () => {
      const view = editableView(world()!);
      view.research = ['electrical-assembly', 'laboratory-research'];
      world.set(view);
      const { root } = await open('medium-fabricator', { recipe: 'electrical-part' });
      expect(spoken(root)).toMatch(/^Uses 10 Metal plate, 20 Recovered wire a minute\. Makes 10 /);
      expect(rates(root)).toEqual(['plate 1 10/min', 'wire 2 20/min', 'electrical-part 1 10/min']);
      const kit = root.querySelector<HTMLElement>('[data-recipe="basic-research-kit"]')!;
      const choice =
        'Uses 7.5 Mechanical part, 7.5 Electrical part a minute. Makes 7.5 Basic research kit a minute.';
      expect(kit.title).toBe(`Basic research kit · ${choice}`);
      expect(kit.getAttribute('aria-description')).toBe(choice);
      expect((await axe.run(root)).violations).toEqual([]);
    });

    it('follows the queued research in a laboratory without moving its slots', async () => {
      const { fixture, root } = await open('laboratory');

      const top = () =>
        root.querySelector('[aria-label="Machine input slots"]')!.getBoundingClientRect().top;

      const before = top();
      expect(rates(root)).toEqual([]);
      const view = editableView(world()!);
      view.opening!.state.researchQueue = ['sorting-logistics'];
      world.set(view);
      await fixture.whenStable();
      expect(rates(root)).toEqual([expect.stringMatching(/^research-kit [\d.]+\/min$/)]);
      expect(top()).toBe(before);
      expect((await axe.run(root)).violations).toEqual([]);
    });

    it('states the coal a generator burns, and nothing for storage', async () => {
      const { fixture, root } = await open('coal-generator');
      expect(rates(root)).toEqual([expect.stringMatching(/^coal [\d.]+\/min$/)]);
      inspectMachine('item-storage');
      await fixture.whenStable();
      expect(root.querySelector('app-machine-rates')).toBeNull();
    });
  });

  it('opens simple equipment as a side panel and keeps rules behind help', async () => {
    inspectMachine('pipe-junction');
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.classList.contains('sw-side-panel')).toBe(true);
    expect(root.textContent).not.toContain('The N marker');
    expect(
      root.querySelector('[aria-label="Overflow help"]')?.getAttribute('aria-description'),
    ).toContain('The N marker');
    expect(root.querySelector('[data-machine-network]')?.textContent).toBeFalsy();
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('shows belt contents only for belts and leaves wiring, ports and removal to the world', async () => {
    inspectMachine('recycler');
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('app-transport-panel')).toBeNull();
    expect(root.textContent).not.toMatch(/Material transport|Wired power|Full recovery|Dismantle/);

    const view = editableView(world()!);
    const belt = { ...view.buildings[0], id: 'belt', buildingId: 'conveyor' as const };
    view.buildings = [belt];
    world.set(view);
    selected.set('belt');
    inspection.set({
      id: 'belt',
      tick: view.tick,
      entity: { id: 'belt', kind: 'building', building: belt, transport: emptyTransport() },
    });
    await fixture.whenStable();
    expect(root.classList.contains('sw-side-panel')).toBe(true);
    expect(root.querySelector('app-transport-panel [data-transport-status]')).not.toBeNull();
    expect(root.querySelector('#conveyor-path')).not.toBeNull();
    expect(root.textContent).not.toMatch(/Connections|Dismantle/);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('docks the side panel left over a clear backdrop and keeps machines centred over a dim one', async () => {
    for (const [kind, backdrop] of [
      ['pipe-junction', 'sw-clear-backdrop'],
      ['recycler', 'cdk-overlay-dark-backdrop'],
    ] as const) {
      inspectMachine(kind);
      TestBed.inject(UiService);
      TestBed.tick();
      const dialog = TestBed.inject(Dialog).openDialogs[0];
      try {
        expect(dialog.overlayRef.backdropElement?.classList.contains(backdrop)).toBe(true);
        const pane = dialog.overlayRef.overlayElement.getBoundingClientRect();
        if (kind === 'pipe-junction') expect(pane.left).toBeLessThanOrEqual(24);
        else expect(pane.left).toBeGreaterThan(0);
      } finally {
        selected.set(null);
        TestBed.tick();
        dialog.close();
      }
    }
  });

  it('provides a separate inspection shell without construction controls', async () => {
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Machine inspection');
    expect(root.textContent).toContain('Loading machine details');
    expect(root.querySelector('[aria-label="Close machine inspection"]')).not.toBeNull();
    expect(root.querySelector('#factory-equipment')).toBeNull();
    expect((await axe.run(root)).violations).toEqual([]);
  });
  it('shows bounded outcomes and local buffers, routes transfers through handcraft exit protection and closes independently of the field kit', async () => {
    const view = editableView(world()!);
    const building = {
      id: 'building-1',
      buildingId: 'recycler' as const,
      position: { x: 3, y: 0, z: 1 },
      cell: { column: 1, row: 0 },
      footprint: { width: 1, depth: 1 },
      rotation: 0 as const,
    };
    view.buildings = [building];
    world.set(view);
    selected.set(building.id);
    inspection.set({
      id: building.id,
      tick: 0,
      entity: {
        id: building.id,
        kind: 'building',
        building,
        machine: newMachine('recycler', building.id, null),
      },
    });
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(
      root
        .querySelector('[aria-label="Mixed-output recycler help"]')
        ?.getAttribute('aria-description'),
    ).toContain('both refined materials within three batches');
    root
      .querySelector('[aria-labelledby="machine-bag-title"] li:nth-child(1) button')!
      .dispatchEvent(new MouseEvent('click', { shiftKey: true, detail: 1 }));
    expect(runtime.requestWorkExit).toHaveBeenCalled();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'factory-transfer',
      target: building.id,
      buffer: 'input',
      direction: 'load',
      item: 'scrap',
      quantity: 100,
      sourceSlot: 0,
    });
    expect((await axe.run(root)).violations).toEqual([]);
    root.querySelector<HTMLButtonElement>('[aria-label="Close machine inspection"]')!.click();
    expect(runtime.closeMachineInspection).toHaveBeenCalledOnce();
  });

  it('uses the shared inventory slot visuals for input/output stacks and explicit empty slots', async () => {
    const machine = newMachine('recycler', 'advice-machine', null);
    machine.input.slots[0] = { item: 'scrap', quantity: 8 };
    machine.output.slots[0] = { item: 'plate', quantity: 3 };
    inspectMachine('recycler', machine);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector('[aria-label="Machine input slots"]')!,
      output = root.querySelector('[aria-label="Machine output slots"]')!;
    expect(input.children).toHaveLength(machine.input.slots.length);
    expect(output.children).toHaveLength(machine.output.slots.length);
    expect(input.querySelector('.occupied')!.textContent).toContain('Mixed scrap');
    expect(input.querySelector('.occupied strong')!.textContent).toBe('8');
    expect(output.querySelector('.occupied strong')!.textContent).toBe('3');
    expect(output.querySelectorAll('.empty')).toHaveLength(machine.output.slots.length - 1);
    const slotHeight = getComputedStyle(output.querySelector('li')!).height;
    expect(slotHeight).toBe(getComputedStyle(input.querySelector('li')!).height);
    expect(parseFloat(slotHeight)).toBeGreaterThanOrEqual(64);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('moves an exact stack in each direction by native dragging or Enter from the keyboard', async () => {
    const view = editableView(world()!);
    view.opening!.bag.slots[0] = { item: 'scrap', quantity: 10 };
    view.opening!.bag.slots[2] = { item: 'scrap', quantity: 25 };
    world.set(view);
    const machine = newMachine('recycler', 'advice-machine', null);
    machine.input.slots[0] = { item: 'scrap', quantity: 95 };
    machine.input.slots[1] = { item: 'scrap', quantity: 100 };
    machine.output.slots[1] = { item: 'plate', quantity: 6 };
    inspectMachine('recycler', machine);

    const original = [window.innerWidth, window.innerHeight] as const;
    try {
      await page.viewport(1366, 768);
      const fixture = TestBed.createComponent(MachineInspectionComponent);
      await fixture.whenStable();
      const root = fixture.nativeElement as HTMLElement;
      const bag = root.querySelector('[aria-labelledby="machine-bag-title"]')!;
      const input = root.querySelector('[aria-labelledby="machine-input-title"]')!;
      const output = root.querySelector('[aria-labelledby="machine-output-title"]')!;
      const secondStack = bag.querySelector('li:nth-child(3) button')!;

      await userEvent.dragAndDrop(secondStack, input, { steps: 12 });
      expect(runtime.command).toHaveBeenLastCalledWith({
        type: 'factory-transfer',
        target: 'advice-machine',
        buffer: 'input',
        direction: 'load',
        item: 'scrap',
        quantity: 5,
        sourceSlot: 2,
      });
      const plate = output.querySelector('button.transfer-stack')!;
      await userEvent.hover(plate);
      await userEvent.dragAndDrop(plate, bag.querySelector('h3')!, { steps: 12 });
      expect(runtime.command).toHaveBeenLastCalledWith({
        type: 'factory-transfer',
        target: 'advice-machine',
        buffer: 'output',
        direction: 'unload',
        item: 'plate',
        quantity: 6,
        sourceSlot: 1,
      });
      const inputStack = input.querySelector<HTMLButtonElement>('li:nth-child(1) button')!;
      await userEvent.click(inputStack);
      expect(runtime.command).toHaveBeenCalledTimes(2);
      inputStack.focus();
      await userEvent.keyboard('{Enter}');
      expect(runtime.command).toHaveBeenLastCalledWith({
        type: 'factory-transfer',
        target: 'advice-machine',
        buffer: 'input',
        direction: 'unload',
        item: 'scrap',
        quantity: 95,
        sourceSlot: 0,
      });
      expect(runtime.command).toHaveBeenCalledTimes(3);
      expect((await axe.run(root)).violations).toEqual([]);
    } finally {
      await page.viewport(...original);
    }
  });

  it('Shift-click moves the clicked stack between the bag and buffers up to available space', async () => {
    const view = editableView(world()!);
    view.opening!.bag.slots[2] = { item: 'scrap', quantity: 25 };
    world.set(view);
    const machine = newMachine('recycler', 'advice-machine', null);
    machine.input.slots[0] = { item: 'scrap', quantity: 95 };
    machine.input.slots[1] = { item: 'scrap', quantity: 100 };
    machine.output.slots[1] = { item: 'plate', quantity: 6 };
    inspectMachine('recycler', machine);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const shiftClick = (inventory: string, index: number) =>
      root
        .querySelector(
          `[aria-labelledby="machine-${inventory}-title"] li:nth-child(${index + 1}) button`,
        )!
        .dispatchEvent(new MouseEvent('click', { shiftKey: true }));

    shiftClick('bag', 2);
    shiftClick('input', 0);
    shiftClick('output', 1);
    expect(runtime.command.mock.calls).toEqual(
      [
        { buffer: 'input', direction: 'load', item: 'scrap', quantity: 5, sourceSlot: 2 },
        { buffer: 'input', direction: 'unload', item: 'scrap', quantity: 95, sourceSlot: 0 },
        { buffer: 'output', direction: 'unload', item: 'plate', quantity: 6, sourceSlot: 1 },
      ].map((move) => [{ type: 'factory-transfer', target: 'advice-machine', ...move }]),
    );
  });

  it('keeps every value readable but locks changes in place while out of reach', async () => {
    inspectMachine('recycler', {
      output: { slots: [{ item: 'plate', quantity: 2 }] },
    });
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    const controls = () => [
      root.querySelector<HTMLButtonElement>('.toggle')!,
      root.querySelector<HTMLButtonElement>('[data-buffer="output"] .area-heading button')!,
    ];

    const places = () =>
      [...root.querySelectorAll('button, .request-status, .transfer-area')].map((element) =>
        element.getBoundingClientRect().toJSON(),
      );

    expect(controls().map((button) => button.disabled)).toEqual([false, false]);
    const before = places();

    runtime.inspectionOutOfReach.set(true);
    await fixture.whenStable();
    expect(controls().map((button) => button.disabled)).toEqual([true, true]);
    expect(places()).toEqual(before);
    expect(root.querySelector('.request-status')?.textContent).toContain(
      'Viewing from a distance. Move within 2 m to make changes.',
    );
    const stacks = [...root.querySelectorAll<HTMLButtonElement>('.transfer-stack')];
    expect(stacks.length).toBeGreaterThan(1);
    for (const stack of stacks) {
      expect(stack.draggable).toBe(false);
      stack.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
      stack.click();
    }
    expect(runtime.command).not.toHaveBeenCalled();
    expect((await axe.run(root)).violations).toEqual([]);

    runtime.inspectionOutOfReach.set(false);
    await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('[data-buffer="output"] .transfer-stack')!.click();
    expect(runtime.command).toHaveBeenCalledOnce();
  });

  it('clears cancelled drags and ignores invalid destinations and a full bag', async () => {
    const view = editableView(world()!);
    view.opening!.bag.slots.fill({ item: 'scrap', quantity: 100 });
    world.set(view);
    const machine = newMachine('recycler', 'advice-machine', null);
    machine.output.slots[0] = { item: 'plate', quantity: 1 };
    inspectMachine('recycler', machine);
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const bag = root.querySelector('[aria-labelledby="machine-bag-title"]')!;
    const input = root.querySelector('[aria-labelledby="machine-input-title"]')!;
    const output = root.querySelector('[aria-labelledby="machine-output-title"]')!;
    const bagStack = bag.querySelector('button')!;
    const outputStack = output.querySelector('button.transfer-stack')!;
    const dataTransfer = new DataTransfer();

    const dispatch = (element: Element, type: string) =>
      element.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }));

    dispatch(bagStack, 'dragstart');
    expect(dispatch(input, 'dragover')).toBe(false);
    dispatch(bagStack, 'dragend');
    expect(dispatch(input, 'dragover')).toBe(true);
    dispatch(input, 'drop');
    dispatch(bagStack, 'dragstart');
    expect(dispatch(output, 'dragover')).toBe(true);
    dispatch(output, 'drop');
    dispatch(bagStack, 'dragend');
    dispatch(outputStack, 'dragstart');
    expect(dispatch(bag, 'dragover')).toBe(true);
    dispatch(bag, 'drop');
    outputStack.dispatchEvent(new MouseEvent('click', { shiftKey: true }));
    await fixture.whenStable();
    expect(runtime.command).not.toHaveBeenCalled();
    expect(root.textContent).toContain('The stack or destination has no room for this transfer.');
  });

  it('rechecks a source after the in-dialog handcraft confirmation', async () => {
    inspectMachine('recycler');
    let continuation: (() => void) | undefined;
    runtime.requestWorkExit.mockImplementationOnce((action) => {
      continuation = action;
      runtime.workExitWarning.set(true);
    });
    runtime.resolveWorkExit.mockImplementationOnce((cancel) => {
      runtime.workExitWarning.set(false);
      if (cancel) continuation?.();
    });
    TestBed.inject(UiService);
    TestBed.tick();
    const dialog = TestBed.inject(Dialog).openDialogs[0];
    (
      (await page
        .getByRole('button', { name: 'Mixed scrap, 100 in slot 1' })
        .element()) as HTMLElement
    ).focus();
    await userEvent.keyboard('{Enter}');
    const warning = page.getByRole('alertdialog');
    await expect.element(warning.getByRole('button', { name: 'Stay and continue' })).toHaveFocus();
    expect(dialog.disableClose).toBe(true);
    const view = editableView(world()!);
    view.opening!.bag.slots[0] = { item: 'wire', quantity: 2 };
    world.set(view);
    await warning.getByRole('button', { name: 'Cancel and leave' }).click();
    await expect
      .element(page.getByRole('status').filter({ hasText: 'stack or destination changed' }))
      .toBeVisible();
    expect(runtime.command).not.toHaveBeenCalled();
    dialog.close();
  });

  it('matches the mounted Field Kit footprint and keeps the header and status outside the scroll region', async () => {
    inspectMachine('recycler');
    const original = [window.innerWidth, window.innerHeight] as const;
    runtime.fieldKitOpen.set(true);
    const kit = TestBed.createComponent(FieldKitComponent);
    await kit.whenStable();
    TestBed.inject(UiService);
    TestBed.tick();
    const dialog = TestBed.inject(Dialog).openDialogs[0];
    const root = dialog.overlayRef.overlayElement.querySelector('app-machine-inspection')!;
    const body = root.querySelector<HTMLElement>('.inspection-content')!;
    const bag = body.querySelector('.bag-area')!;
    const buffers = body.querySelector('.buffer-grid')!;
    const close = root.querySelector('header button')!;
    const status = root.querySelector('.request-status')!;
    const kitFrame = (kit.nativeElement as HTMLElement).querySelector('#field-kit')!;
    try {
      for (const [width, height] of [
        [1920, 1080],
        [1366, 768],
        [1280, 720],
        [390, 844],
        [640, 360],
      ]) {
        await page.viewport(width, height);
        await kit.whenStable();
        body.scrollTop = 0;
        const frame = root.getBoundingClientRect();
        const expected = kitFrame.getBoundingClientRect();
        expect(frame.width).toBeCloseTo(expected.width, 0);
        expect(frame.height).toBeCloseTo(expected.height, 0);
        expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth);
        const bagBounds = bag.getBoundingClientRect();
        const bufferBounds = buffers.getBoundingClientRect();
        if (width >= 1280) {
          expect(bagBounds.right).toBeLessThan(bufferBounds.left);
          expect(bagBounds.top).toBe(bufferBounds.top);
          expect(
            Math.max(bagBounds.bottom, bufferBounds.bottom),
            `${width}×${height}`,
          ).toBeLessThanOrEqual(body.getBoundingClientRect().bottom);
        } else {
          expect(bagBounds.bottom).toBeLessThan(bufferBounds.top);
        }
        const fixed = [close, status].map((element) => element.getBoundingClientRect().top);
        body.scrollTop = body.scrollHeight;
        expect([close, status].map((element) => element.getBoundingClientRect().top)).toEqual(
          fixed,
        );
      }
    } finally {
      dialog.close();
      await page.viewport(...original);
    }
  });

  it('collects all output with one guarded request', async () => {
    const view = editableView(world()!);
    const building = {
      id: 'building-1',
      buildingId: 'recycler' as const,
      position: { x: 3, y: 0, z: 1 },
      cell: { column: 1, row: 0 },
      footprint: { width: 1, depth: 1 },
      rotation: 0 as const,
    };
    view.buildings = [building];
    world.set(view);
    selected.set(building.id);
    const machine = newMachine('recycler', building.id, null);
    let tick = 0;

    const publish = () =>
      inspection.set({
        id: building.id,
        tick: ++tick,
        entity: { id: building.id, kind: 'building', building, machine: structuredClone(machine) },
      });

    publish();
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement,
      collect = [...root.querySelectorAll('button')].find(
        (button) => button.textContent?.trim() === 'Collect all output',
      )!;
    expect(collect.disabled).toBe(true);
    // A controller starts on Collect all, or on the bag while there is nothing to collect.
    const bag = root.querySelector('.bag-area app-inventory-slots')!;
    expect(bag.hasAttribute('data-controller-start')).toBe(true);
    machine.output.slots[0] = { item: 'plate', quantity: 6 };
    machine.output.slots[1] = { item: 'wire', quantity: 8 };
    publish();
    await fixture.whenStable();
    expect(collect.disabled).toBe(false);
    expect(collect.hasAttribute('data-controller-start')).toBe(true);
    expect(bag.hasAttribute('data-controller-start')).toBe(false);
    collect.click();
    expect(runtime.requestWorkExit).toHaveBeenCalledTimes(1);
    expect(runtime.command).toHaveBeenCalledTimes(1);
    expect(runtime.command).toHaveBeenCalledWith({
      type: 'factory-collect-output',
      target: building.id,
    });
    machine.output.slots.fill(null);
    publish();
    await fixture.whenStable();
    expect(collect.disabled).toBe(true);
    expect(root.contains(collect)).toBe(true);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('applies a recipe directly from the grid and keeps dependent controls on the worker-confirmed recipe', async () => {
    const view = editableView(world()!);
    view.research = OPENING_TECHNOLOGIES.map((t) => t.id);
    view.opening!.bag.slots[0] = { item: 'scrap', quantity: 100 };
    view.opening!.bag.slots[1] = { item: 'plate', quantity: 40 };
    view.opening!.bag.slots[2] = { item: 'wire', quantity: 30 };
    view.opening!.bag.slots[3] = { item: 'mechanical-part', quantity: 10 };
    view.opening!.bag.slots[4] = { item: 'electrical-part', quantity: 10 };
    const building = {
      id: 'building-1',
      buildingId: 'medium-fabricator' as const,
      position: { x: 3, y: 0, z: 1 },
      cell: { column: 1, row: 0 },
      footprint: { width: 1, depth: 1 },
      rotation: 0 as const,
    };
    const machine = newMachine('medium-fabricator', building.id, null);
    machine.recipe = 'electrical-part';
    view.buildings = [building];
    world.set(view);
    selected.set(building.id);
    let tick = 0;

    const publish = () =>
      inspection.set({
        id: building.id,
        tick: ++tick,
        entity: {
          id: building.id,
          kind: 'building',
          building,
          machine: structuredClone(machine),
        },
      });

    publish();
    const fixture = TestBed.createComponent(MachineInspectionComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement,
      picker = root.querySelector<HTMLElement>('#fabrication-recipe-options')!;

    /** Bag stacks the machine accepts can be dragged in; the rest are plain slots. */
    const materials = () =>
      [...root.querySelectorAll('[aria-labelledby="machine-bag-title"] button.transfer-stack')].map(
        (button) => button.getAttribute('aria-label')!.split(',')[0],
      );

    /** Every stack the machine holds can be dragged back to the bag. */
    const held = () =>
      [
        ...root.querySelectorAll(
          '[aria-label="Machine input slots"] button.transfer-stack, [aria-label="Machine output slots"] button.transfer-stack',
        ),
      ].map((button) => button.getAttribute('aria-label')!.split(',')[0]);

    expect(materials()).toEqual(['Metal plate', 'Recovered wire']);
    expect(picker.hidden).toBe(true);
    expect(root.querySelector('.fabrication-recipes figcaption')?.textContent).toContain(
      'Electrical part',
    );
    expect(held()).toEqual([]);
    [...root.querySelectorAll('button')]
      .find((button) => button.textContent?.trim() === 'Change recipe')!
      .click();
    await fixture.whenStable();
    expect(picker.hidden).toBe(false);
    expect(picker.querySelector('[data-recipe="metal-plate"]')).toBeNull();
    expect(
      picker.querySelector('[data-recipe="electrical-part"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
    picker.querySelector<HTMLButtonElement>('[data-recipe="basic-research-kit"]')!.click();
    expect(runtime.command).toHaveBeenLastCalledWith({
      type: 'factory-configure',
      target: building.id,
      enabled: true,
      recipe: 'basic-research-kit',
    });
    publish();
    await fixture.whenStable();
    expect(picker.hidden).toBe(false);
    expect(materials()).toEqual(['Metal plate', 'Recovered wire']);
    machine.recipe = 'basic-research-kit';
    publish();
    await fixture.whenStable();
    expect(picker.hidden).toBe(true);
    expect(materials()).toEqual(['Mechanical part', 'Electrical part']);
    machine.input.slots[0] = { item: 'plate', quantity: 4 };
    machine.output.slots[0] = { item: 'electrical-part', quantity: 1 };
    publish();
    await fixture.whenStable();
    expect(materials()).not.toContain('Metal plate');
    expect(held()).toEqual(['Metal plate', 'Electrical part']);
    machine.recipe = null;
    publish();
    await fixture.whenStable();
    expect(materials()).toEqual([]);
    expect(held()).toEqual(['Metal plate', 'Electrical part']);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it.each([1100, 350])(
    'anchors inspection controls across empty, working and blocked cycles at %i px',
    async (width) => {
      for (const kind of ['extractor', 'deep-extractor', 'recycler'] as const) {
        const view = editableView(world()!);
        const building = {
          id: 'building-1',
          buildingId: kind,
          position: { x: 3, y: 0, z: 1 },
          cell: { column: 1, row: 0 },
          footprint: { width: 1, depth: 1 },
          rotation: 0 as const,
        };
        view.buildings = [building];
        world.set(view);
        selected.set(building.id);
        const machine = newMachine(kind, building.id, isExtractor(kind) ? 'scrap' : null);
        let tick = 0;

        const publish = (job: FactoryJob | null, stocked: boolean, blocked = false) => {
          machine.job = job;
          machine.status = blocked ? 'blocked' : job ? 'working' : 'idle';
          machine.requested = machine.allocated = job && !blocked ? 120 : 0;
          machine.output.slots = machine.output.slots.map((_, i) =>
            stocked
              ? {
                  item: isExtractor(kind) ? 'scrap' : ['plate', 'wire', 'scrap'][i % 3],
                  quantity: 100,
                }
              : null,
          );
          inspection.set({
            id: building.id,
            tick: ++tick,
            entity: {
              id: building.id,
              kind: 'building',
              building,
              machine: structuredClone(machine),
            },
          });
          world.update((current) => ({
            ...current!,
            factory: {
              ...current!.factory!,
              available: stocked ? 1000 : 999.9,
              requested: machine.requested,
              used: machine.allocated,
            },
          }));
        };

        publish(null, false);
        const fixture = TestBed.createComponent(MachineInspectionComponent);
        await fixture.whenStable();
        const root = fixture.nativeElement as HTMLElement;
        root.style.width = `${width}px`;
        root.style.height = '800px';
        const toggle = root.querySelector<HTMLButtonElement>('app-inspection-status .toggle')!;
        const status = root.querySelector('app-inspection-status')!;
        expect(status.querySelector('.toggle')?.textContent).toContain('Disable machine');
        expect(status.querySelector('[data-machine-power]')).not.toBeNull();
        expect(status.nextElementSibling?.matches('.local-buffers')).toBe(true);
        toggle.focus();

        const geometry = () => [
          root.querySelector('.machine-work')!.getBoundingClientRect().height,
          root.querySelector('.move-hint')!.getBoundingClientRect().top,
          root.querySelector('[aria-label="Machine output slots"]')!.getBoundingClientRect().top,
          root.querySelector('[aria-label="Machine output slots"]')!.getBoundingClientRect().bottom,
          root.scrollHeight,
        ];

        const baseline = geometry();
        const outcomes =
          kind === 'recycler' ? RECYCLER_OUTCOMES : [[{ item: 'scrap', quantity: 4 }]];
        for (const outputs of outcomes) {
          const job: FactoryJob = {
            recipe: kind === 'recycler' ? 'recycle-scrap' : 'extract-scrap',
            remaining: 0.9,
            inputs: kind === 'recycler' ? [{ item: 'scrap', quantity: 8 }] : [],
            outputs: outputs.map((s) => ({ ...s })),
            outputCommitted: false,
          };
          publish(job, false);
          await fixture.whenStable();
          expect(geometry()).toEqual(baseline);
          expect(
            root.querySelector<HTMLProgressElement>('.machine-work progress')!.value,
          ).toBeCloseTo(1 - 0.9 / { extractor: 2, 'deep-extractor': 1, recycler: 8 }[kind]);
          publish(null, true); // Between operations, with output appearing/stacking.
          await fixture.whenStable();
          expect(geometry()).toEqual(baseline);
          publish({ ...job, remaining: 0, outputCommitted: kind === 'recycler' }, true, true);
          await fixture.whenStable();
          expect(geometry()).toEqual(baseline);
          expect(root.querySelector<HTMLProgressElement>('.machine-work progress')!.value).toBe(1);
          expect(document.activeElement).toBe(toggle);
        }
        expect((await axe.run(root)).violations).toEqual([]);
        fixture.destroy();
      }
    },
  );
});
