import { computed, DOCUMENT, inject, InjectionToken, Service, signal } from '@angular/core';
import type { MachineKind } from '@contracts/factory';
import { BALANCE_TUNING } from '@content/balance-tuning';
import {
  readTuning,
  type BalanceNumber,
  type BalanceTuning,
  type RecipeTuning,
  type TechnologyTuning,
} from '@content/balance';
import {
  balanceChanges,
  balanceProblems,
  balanceRules,
  compactTuning,
  STARTING_RULES,
} from './balance-rules';
import { machineWork } from './machine-work';

/** The numbers the game was built with. Tests give their own. */
export const GAME_TUNING = new InjectionToken<BalanceTuning>('Game balance', {
  factory: () => BALANCE_TUNING,
});

export const BALANCE_ENDPOINT = '/dev-api/balance';

/** The development server reloads the page whenever a file changes, so changes are kept here. */
const DRAFT_KEY = 'scrapworks-balance-draft';

/** The numbers being tried, next to the numbers the game has now. */
@Service({ autoProvided: false })
export class BalanceStore {
  private readonly window = inject(DOCUMENT).defaultView!;
  private readonly tuning = signal(inject(GAME_TUNING));
  private readonly draft = signal(this.stored() ?? this.tuning());
  public readonly game = computed(() => balanceRules(this.tuning()));
  public readonly rules = computed(() => balanceRules(this.draft()));
  public readonly work = computed(() => machineWork(this.rules()));
  public readonly gameWork = computed(() => machineWork(this.game()));
  public readonly problems = computed(() => balanceProblems(this.rules()));
  /** What saving would change in the game. */
  public readonly changes = computed(() => balanceChanges(this.game(), this.rules()));
  /** How far the numbers have moved from the ones the game started with. */
  public readonly fromStart = computed(() => balanceChanges(STARTING_RULES, this.rules()).length);

  public setNumber(key: BalanceNumber, value: number): void {
    this.change((draft) => ({ ...draft, numbers: { ...draft.numbers, [key]: value } }));
  }

  public setWatts(machine: MachineKind, value: number): void {
    this.change((draft) => ({ ...draft, watts: { ...draft.watts, [machine]: value } }));
  }

  /** A result can lose an item by setting it to zero, and gain one by setting it above zero. */
  public setOutcome(at: number, item: string, quantity: number): void {
    const outcomes = this.rules().outcomes.map((outcome, index) => {
      if (index !== at) return outcome;
      return ['plate', 'wire', 'scrap'].flatMap((entry) => {
        const amount =
          entry === item
            ? quantity
            : (outcome.find((stack) => stack.item === entry)?.quantity ?? 0);
        return amount ? [{ item: entry, quantity: amount }] : [];
      });
    });
    if (outcomes[at].length) this.change((draft) => ({ ...draft, recyclerOutcomes: outcomes }));
  }

  public setRecipe(id: string, change: RecipeTuning): void {
    this.change((draft) => ({
      ...draft,
      recipes: { ...draft.recipes, [id]: { ...draft.recipes?.[id], ...change } },
    }));
  }

  public setTechnology(id: string, change: TechnologyTuning): void {
    this.change((draft) => ({
      ...draft,
      technologies: { ...draft.technologies, [id]: { ...draft.technologies?.[id], ...change } },
    }));
  }

  public undoAll(): void {
    this.change(() => this.tuning());
  }

  public useStartingNumbers(): void {
    this.change(() => ({}));
  }

  /** Write the numbers into the project. Resolves to the message to show. */
  public async save(): Promise<string> {
    const draft = this.draft();
    try {
      const response = await fetch(BALANCE_ENDPOINT, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(draft),
      });
      if (!response.headers.get('content-type')?.startsWith('application/json'))
        throw new Error('the project is not running through yarn dev');
      const { message } = (await response.json()) as { message: string };
      if (!response.ok) throw new Error(message);
      this.tuning.set(draft);
      return `${message} Commit that file to send the numbers to the live build.`;
    } catch (error) {
      return `Not saved: ${error instanceof Error ? error.message : String(error)}. You can copy the changes instead.`;
    }
  }

  private change(next: (draft: BalanceTuning) => BalanceTuning): void {
    const draft = compactTuning(next(this.draft()));
    this.draft.set(draft);
    this.window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  }

  private stored(): BalanceTuning | null {
    const text = this.window.sessionStorage.getItem(DRAFT_KEY);
    if (!text) return null;
    try {
      return readTuning(JSON.parse(text));
    } catch {
      return null;
    }
  }
}
