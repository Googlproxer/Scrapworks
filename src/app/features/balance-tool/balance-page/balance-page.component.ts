import { Component, computed, DOCUMENT, inject, signal } from '@angular/core';
import { BalanceStore } from '../balance-store';
import { FactoryViewComponent } from '../factory-view/factory-view.component';
import { MachineEditorComponent } from '../machine-editor/machine-editor.component';
import { MachineListComponent } from '../machine-list/machine-list.component';
import { ResearchViewComponent } from '../research-view/research-view.component';

const TABS = [
  { id: 'machines', label: 'Machines' },
  { id: 'factory', label: 'Whole factory' },
  { id: 'research', label: 'Research' },
  { id: 'changes', label: 'Changes' },
] as const;

type Tab = (typeof TABS)[number]['id'];

/** Development page for balancing machines, recipes and research. */
@Component({
  selector: 'app-balance-page',
  imports: [
    FactoryViewComponent,
    MachineEditorComponent,
    MachineListComponent,
    ResearchViewComponent,
  ],
  providers: [BalanceStore],
  templateUrl: './balance-page.component.html',
  styleUrl: './balance-page.component.scss',
  host: { class: 'sw-ui' },
})
export class BalancePageComponent {
  private readonly document = inject(DOCUMENT);
  protected readonly store = inject(BalanceStore);
  protected readonly tabs = TABS;
  protected readonly tab = signal<Tab>('machines');
  protected readonly selected = signal<string | null>('extractor:scrap');
  protected readonly saving = signal(false);
  protected readonly message = signal('');
  protected readonly state = computed(() => {
    const problems = this.store.problems();
    if (problems.length) return `Cannot be saved yet. ${problems[0]}`;
    const changes = this.store.changes().length;
    if (changes) return `${changes} ${changes === 1 ? 'change' : 'changes'} not saved.`;
    return this.message() || 'These are the numbers in the game now.';
  });
  protected readonly ready = computed(
    () => !this.saving() && !this.store.problems().length && this.store.changes().length > 0,
  );

  protected async save(): Promise<void> {
    this.saving.set(true);
    this.message.set(await this.store.save());
    this.saving.set(false);
  }

  protected async copy(): Promise<void> {
    const text = this.store
      .changes()
      .map(({ label, from, to }) => `${label}: ${from} → ${to}`)
      .join('\n');
    try {
      await this.document.defaultView!.navigator.clipboard.writeText(text);
      this.message.set('Copied. Paste the list into the project chat to have it applied.');
    } catch {
      this.message.set('The browser did not allow copying.');
    }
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
}
