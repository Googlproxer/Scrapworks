import { DatePipe } from '@angular/common';
import { Component, computed, DestroyRef, DOCUMENT, inject, signal } from '@angular/core';
import { assertWorldDefinition, type WorldDefinition } from '@contracts/world';
import { authoredMapKey } from '@core/authored-map';
import { readBackup } from '../../../../persistence/save-backup';
import { saveCompatibility } from '../../../../persistence/save-compatibility';
import { decodeMetadata } from '../../../../persistence/save-codec';
import type { StoredEnvelope } from '../../../../persistence/stored-saves';
import { SaveCompatibilityBadgeComponent } from '../../save/save-compatibility-badge/save-compatibility-badge.component';
import { DataTreeComponent } from '../data-tree/data-tree.component';
import { inspectSave, messageOf, readableCopy, type InspectedSave } from '../inspected-save';
import { readFactory, type Finding, type SavedFactory } from '../save-factory';
import { SaveMapComponent } from '../save-map/save-map.component';
import { SaveOverviewComponent } from '../save-overview/save-overview.component';
import { SAVED_GAME_SOURCE } from '../saved-game-source';
import { ThingDetailComponent } from '../thing-detail/thing-detail.component';
import { ThingListComponent } from '../thing-list/thing-list.component';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'map', label: 'Map' },
  { id: 'data', label: 'Raw data' },
] as const;

type Tab = (typeof TABS)[number]['id'];

interface StoredChoice {
  readonly key: string;
  readonly name: string;
  readonly kind: string;
  readonly savedAt: string | null;
}

function describe(key: string, metadata: unknown): StoredChoice {
  try {
    const { name, kind, sequence, savedAt } = decodeMetadata(metadata);
    return { key, name, kind: `${kind === 'auto' ? 'autosave' : 'manual'} ${sequence}`, savedAt };
  } catch {
    return { key, name: 'Damaged save', kind: key.slice(0, 40), savedAt: null };
  }
}

/** Development page for looking inside saved games. It never changes a save. */
@Component({
  selector: 'app-save-inspector-page',
  imports: [
    DatePipe,
    DataTreeComponent,
    SaveCompatibilityBadgeComponent,
    SaveMapComponent,
    SaveOverviewComponent,
    ThingDetailComponent,
    ThingListComponent,
  ],
  templateUrl: './save-inspector-page.component.html',
  styleUrl: './save-inspector-page.component.scss',
  host: { class: 'sw-ui' },
})
export class SaveInspectorPageComponent {
  private readonly document = inject(DOCUMENT);
  private readonly source = inject(SAVED_GAME_SOURCE);
  private readonly closed = new AbortController();
  protected readonly tabs = TABS;
  protected readonly tab = signal<Tab>('overview');
  protected readonly stored = signal<readonly StoredChoice[]>([]);
  protected readonly chosen = signal('');
  protected readonly status = signal('Looking for saves in this browser…');
  protected readonly opened = signal<{
    readonly save: InspectedSave;
    readonly factory: SavedFactory;
  } | null>(null);
  protected readonly selected = signal<string | null>(null);
  protected readonly finding = signal<Finding | null>(null);
  protected readonly highlighted = computed(() => this.finding()?.ids ?? []);
  private readonly map = signal<{ definition: WorldDefinition; key: string } | null>(null);
  protected readonly verdict = computed(() => {
    const save = this.opened()?.save;
    // The usual verdict trusts the description. Here the contents have been read as well.
    return save?.metadata
      ? saveCompatibility(save.metadata, {
          mapKey: this.map()?.key,
          loadFailure: save.problems[0],
        })
      : null;
  });
  /** The ground is drawn only for saves made on the map this version ships. */
  protected readonly definition = computed(() => {
    const map = this.map();
    return map && map.key === this.opened()?.save.metadata?.mapKey ? map.definition : null;
  });
  private request = 0;

  public constructor() {
    inject(DestroyRef).onDestroy(() => this.closed.abort());
    void this.loadMap();
    void this.refresh(true);
  }

  /** Read the list again; the game may have saved since. */
  protected async refresh(openNewest = false): Promise<void> {
    try {
      const stored = (await this.source.list())
        .map(({ key, metadata }) => describe(key, metadata))
        .sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? ''));
      if (this.closed.signal.aborted) return;
      this.stored.set(stored);
      if (!stored.length)
        this.status.set('This browser has no saves at this address. You can open a backup file.');
      else if (openNewest && !this.request) await this.open(stored[0].key);
      else this.status.set(`${stored.length} saves in this browser.`);
    } catch (error) {
      this.status.set(`The saves in this browser could not be listed: ${messageOf(error)}`);
    }
  }

  protected async open(key: string): Promise<void> {
    if (!key) return;
    this.chosen.set(key);
    await this.show('This browser', () => this.source.read(key));
  }

  protected async openFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.chosen.set('');
    await this.show(file.name, async () => ({ envelope: await readBackup(file), problems: [] }));
  }

  protected choose(id: string): void {
    this.selected.set(id);
  }

  protected showFinding(finding: Finding): void {
    this.finding.set(finding);
    this.selected.set(finding.ids[0] ?? null);
    this.tab.set('map');
  }

  /** Arrow keys move between tabs, as the tab pattern expects. */
  protected moveTab(event: KeyboardEvent): void {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const at = TABS.findIndex(({ id }) => id === this.tab());
    const { id } = TABS[(at + step + TABS.length) % TABS.length];
    this.tab.set(id);
    this.document.getElementById(`${id}-tab`)?.focus();
  }

  protected download(): void {
    const save = this.opened()?.save;
    if (!save) return;
    const url = URL.createObjectURL(new Blob([readableCopy(save)], { type: 'application/json' }));
    const link = this.document.createElement('a');
    link.href = url;
    link.download = `readable-${save.metadata?.token ?? 'save'}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  private async show(source: string, read: () => Promise<StoredEnvelope>): Promise<void> {
    const request = ++this.request;
    this.status.set(`Opening ${source === 'This browser' ? 'the save' : source}…`);
    try {
      const { envelope, problems } = await read();
      // Let the message appear first: a very large factory takes a few seconds to unpack.
      await new Promise((resolve) => setTimeout(resolve));
      if (request !== this.request || this.closed.signal.aborted) return;
      const save = inspectSave(envelope, source, problems);
      this.opened.set({ save, factory: readFactory(save) });
      this.selected.set(null);
      this.finding.set(null);
      this.status.set(`${save.entities.length.toLocaleString('en')} things read.`);
    } catch (error) {
      if (request !== this.request) return;
      this.opened.set(null);
      this.status.set(`This save could not be opened: ${messageOf(error)}`);
    }
  }

  private async loadMap(): Promise<void> {
    try {
      const response = await fetch(new URL('scene/worlds/game.json', this.document.baseURI), {
        signal: this.closed.signal,
      });
      const definition: unknown = await response.json();
      assertWorldDefinition(definition);
      this.map.set({ definition, key: authoredMapKey(definition) });
    } catch {
      // Everything else still works. The badge says that the map has not been checked.
    }
  }
}
