import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import axe from 'axe-core';
import { developmentRoutes } from '../../../development.routes.development';

describe('BalancePageComponent', () => {
  const clear = () => sessionStorage.removeItem('scrapworks-balance-draft');

  beforeEach(() => {
    clear();
    TestBed.configureTestingModule({ providers: [provideRouter(developmentRoutes)] });
  });

  afterEach(clear);

  async function open() {
    const harness = await RouterTestingHarness.create('/dev/balance');
    const root = harness.routeNativeElement!;
    root.style.blockSize = '800px';

    const find = <T extends HTMLElement = HTMLElement>(selector: string) =>
      root.querySelector<T>(selector)!;

    const type = async (selector: string, value: string) => {
      const field = find<HTMLInputElement>(selector);
      field.value = value;
      field.dispatchEvent(new Event('change'));
      await harness.fixture.whenStable();
    };

    const click = async (selector: string) => {
      find(selector).click();
      await harness.fixture.whenStable();
    };

    return { root, find, type, click };
  }

  it('shows rates each minute and what keeps pace with a machine', async () => {
    const { root, find, type, click } = await open();
    expect(find('[data-work="recycler"]').textContent).toMatch(
      /60 Mixed scrap.*13.5 Metal plate.*21 Recovered wire/s,
    );

    const feeds = () => find('[data-side="Feeds"]').textContent;

    expect(feeds()).toMatch(/2\s*Mixed-output recycler: Mixed scrap/);
    expect((await axe.run(root)).violations).toEqual([]);

    // A slower extractor is set by its rate; the batch stays and the time follows.
    await type('[data-amount="outputs:scrap"] td:last-child input', '60');
    expect(feeds()).toMatch(/1\s*Mixed-output recycler: Mixed scrap/);
    expect(find('[data-state]').textContent).toBe('1 change not saved.');
    await click('#changes-tab');
    expect(find('[data-changes]').textContent).toContain(
      'Extractor: seconds for each batch of scrap: 2 → 4',
    );
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('tunes a deep extractor by how much faster it is than the first', async () => {
    const { root, find, type, click } = await open();
    await click('[data-work="deep-extractor:iron-ore"] button');
    await type('[data-amount="outputs:iron-ore"] td:last-child input', '300');
    expect(find('[data-work="deep-extractor:iron-ore"]').textContent).toContain('300 Iron ore');
    // Every deposit follows, because the speed belongs to the machine.
    expect(find('[data-work="deep-extractor:scrap"]').textContent).toContain('300 Mixed scrap');
    await click('#changes-tab');
    expect(find('[data-changes]').textContent).toContain(
      'Deep extractor: speed compared with the first extractor: 2 → 2.5',
    );
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('refuses to save numbers that make material from nothing', async () => {
    const { root, find, type, click } = await open();
    await click('[data-work="recycler"] button');
    await type('[data-outcome="0"] td:nth-of-type(1) input', '4');
    expect(find('[data-state]').textContent).toContain('Recycler result 1');
    expect(find<HTMLButtonElement>('[data-save]').disabled).toBe(true);
    expect((await axe.run(root)).violations).toEqual([]);
    await type('[data-outcome="0"] td:nth-of-type(2) input', '0');
    await type('[data-outcome="0"] td:nth-of-type(3) input', '0');
    expect(find<HTMLButtonElement>('[data-save]').disabled).toBe(false);
  });

  it('plans a factory, prices research, and saves both kinds of change', async () => {
    const request = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(Response.json({ message: 'Saved.' }));
    const { root, find, type, click } = await open();
    await click('#factory-tab');
    expect(find('[data-row="recycler"] strong').textContent).toBe('2');
    expect(find('[data-surplus]').textContent).toContain('24 Recovered wire');
    await click('[data-return-scrap]');
    expect(find('[data-row="recycler"] strong').textContent).toBe('3');
    expect((await axe.run(root)).violations).toEqual([]);

    await click('#research-tab');
    await type('[data-technology="coal-power"] td:nth-of-type(1) input', '30');
    expect((await axe.run(root)).violations).toEqual([]);
    await click('[data-save]');
    await vi.waitFor(() => expect(find('[data-state]').textContent).toContain('Saved.'));
    const [url, { method, body }] = request.mock.calls[0] as [string, RequestInit];
    expect([url, method]).toEqual(['/dev-api/balance', 'PUT']);
    expect(JSON.parse(body as string)).toEqual({
      technologies: { 'coal-power': { costs: [{ item: 'research-kit', quantity: 30 }] } },
    });
  });

  it('says how to pass on changes when the project cannot be reached', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>', { status: 200 }));
    const { find, type, click } = await open();
    await type('[data-amount="outputs:scrap"] td:last-child input', '60');
    await click('[data-save]');
    await vi.waitFor(() =>
      expect(find('[data-message]').textContent).toMatch(/Not saved.*copy the changes/),
    );
    expect(find<HTMLButtonElement>('[data-save]').disabled).toBe(false);
  });
});
