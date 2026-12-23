import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { emptyTransport } from '@content/transport';
import type { MachineKind, PlaceableKind } from '@contracts/factory';
import type { SimulationSnapshot } from '@contracts/simulation';
import { makeBuilding } from '@simulation/construction';
import { Simulation } from '@simulation/ecs-runtime';
import { newMachine } from '@simulation/factory';
import axe from 'axe-core';
import { saveFixture } from '../../../../../tests/support/save-fixture';
import { worldFixture } from '../../../../../tests/support/world-fixture';
import { createBackup } from '../../../../persistence/save-backup';
import { developmentRoutes } from '../../../development.routes.development';
import { SAVED_GAME_SOURCE } from '../saved-game-source';

function world(): SimulationSnapshot {
  const simulation = new Simulation(worldFixture());
  try {
    return simulation.capture();
  } finally {
    simulation.dispose();
  }
}

/** An extractor and a belt that touch, with no connection saved between them. */
function unconnectedLine() {
  const save = world();
  save.resources.factory = { connections: [], transport: { connections: [], cursors: {} } };

  const add = (kind: PlaceableKind, column: number, row: number) => {
    const id = `building-${save.resources.nextEntityId++}`;
    save.entities.push({
      id,
      kind: 'building',
      building: makeBuilding(save.definition, id, kind, { column, row }, 0),
      ...(kind === 'conveyor'
        ? { transport: emptyTransport() }
        : { machine: newMachine(kind as MachineKind, id, null) }),
    });
    return id;
  };

  return {
    extractor: add('extractor', 2, 2),
    belt: add('conveyor', 3, 5),
    save: saveFixture(save),
  };
}

describe('SaveInspectorPageComponent', () => {
  const list = vi.fn();
  const read = vi.fn();

  beforeEach(() => {
    list.mockReset();
    read.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(developmentRoutes),
        { provide: SAVED_GAME_SOURCE, useValue: { list, read } },
      ],
    });
    vi.spyOn(globalThis, 'fetch').mockImplementation(() =>
      Promise.resolve(Response.json(worldFixture())),
    );
  });

  async function open() {
    const harness = await RouterTestingHarness.create('/dev/saves');
    const root = harness.routeNativeElement!;
    root.style.blockSize = '800px';

    const settle = async (text: string) => {
      await vi.waitFor(() => expect(root.textContent).toContain(text));
      await harness.fixture.whenStable();
    };

    return { root, settle, stable: () => harness.fixture.whenStable() };
  }

  it('opens the newest save, leads from a problem to the map, and follows connections', async () => {
    const { save, extractor, belt } = unconnectedLine();
    list.mockResolvedValue([
      { key: 'broken', metadata: { token: 'broken' } },
      { key: save.token, metadata: save },
    ]);
    read.mockResolvedValue({ envelope: save, problems: [] });
    const { root, settle, stable } = await open();
    await settle('things read');
    await settle('Works with this version');
    expect(read).toHaveBeenCalledExactlyOnceWith(save.token);
    expect(root.querySelector('#stored-save')?.textContent).toContain('Damaged save');
    expect(root.querySelector('app-save-overview')?.textContent).toContain('Fixture run');
    expect((await axe.run(root)).violations).toEqual([]);

    root.querySelector<HTMLButtonElement>('[data-finding="problem"] button')!.click();
    await stable();
    const detail = root.querySelector('app-thing-detail')!;
    expect(detail.querySelector('h2')?.textContent).toBe('Extractor');
    expect(detail.querySelector('[data-port="front"]')?.textContent).toContain('Not connected.');
    expect(root.querySelectorAll('[data-thing]')).toHaveLength(2);
    expect((await axe.run(root)).violations).toEqual([]);

    detail.querySelector<HTMLButtonElement>('[data-port="front"] button')!.click();
    await stable();
    expect(detail.querySelector('h2')?.textContent).toBe('Conveyor');
    expect(root.querySelector(`[data-thing="${belt}"]`)?.getAttribute('aria-current')).toBe('true');

    root.querySelector<HTMLButtonElement>('[data-clear-finding]')!.click();
    await stable();
    const search = root.querySelector<HTMLInputElement>('#thing-search')!;
    search.value = extractor;
    search.dispatchEvent(new Event('input'));
    await stable();
    expect(root.querySelectorAll('[data-thing]')).toHaveLength(1);

    const tab = root.querySelector<HTMLButtonElement>('#map-tab')!;
    tab.focus();
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await stable();
    expect(document.activeElement?.id).toBe('data-tab');
    expect(root.querySelector('app-data-tree')?.textContent).toContain('Fixture run');
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('opens a backup file and says so when a file is not a save', async () => {
    list.mockResolvedValue([]);
    const { root, settle } = await open();
    await settle('This browser has no saves at this address.');
    const input = root.querySelector<HTMLInputElement>('#save-file')!;

    const choose = (data: BlobPart, name: string) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([data], name));
      input.files = transfer.files;
      input.dispatchEvent(new Event('change'));
    };

    choose((await createBackup(unconnectedLine().save)).data, 'run.scrapworks');
    await settle('things read');
    expect(root.querySelector('app-save-overview')?.textContent).toContain('run.scrapworks');
    choose('hello', 'notes.json');
    await settle('This save could not be opened');
    expect(root.querySelector('#save-panel')?.textContent).toContain('No save is open.');
  });
});
