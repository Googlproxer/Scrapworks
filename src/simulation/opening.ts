import type { OpeningRecipe } from '@content/opening';
import {
  LEGACY_OPENING,
  personalWorkSeconds,
  chargeCapacity,
  OPENING_SETTINGS as settings,
  turnsToFull,
  validateOpeningCatalogue,
} from '@content/opening';
import type { OpeningCommand, OpeningData, OpeningView } from '@contracts/opening';
import type { OpeningEvent } from '@contracts/session-event';
import type { InventoryData, ItemStack } from '@contracts/simulation';
import type { CommandResult, WorldPosition } from '@contracts/world';
import { available, planTransaction, transact, quantity } from './domain/inventory';
import { emptyToolbar, isToolbarSlot } from '@contracts/toolbar';
import type { TestingCheckpointId } from '@contracts/testing-checkpoint';
import { isPlaceable } from '@content/factory';
import { handcraftBagOutput } from './domain/work';
import { advanceResearch, type ResearchSource } from './domain/research';
import { researchRemovalGroup, validResearchQueue } from '@core/research-prerequisites';
import { sameData } from '@core/data-equality';
import type { OpeningContext, SimulationEntity } from './opening-context';
import { MiniFabWork, signature } from './minifab-work';
import { planTestingCheckpoint } from './testing-checkpoint';
import { WATER_CANISTER } from '@content/canisters';
import { depositDistance } from '@content/deposit-collision';
import { depositSealed, isResourceId } from '@content/resources';

const copy = (items: readonly ItemStack[]): ItemStack[] => items.map((item) => ({ ...item }));

const pileDistance = (a: WorldPosition, b: WorldPosition): number =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function newOpening(): OpeningData {
  return {
    toolbar: emptyToolbar(),
    salvage: null,
    handcraft: null,
    handcraftVisible: false,
    handcraftSuspended: false,
    researchQueue: [],
    fieldEnabled: true,
    moved: false,
    minifab: {
      owned: false,
      request: null,
      job: null,
      input: [],
      output: [],
      outputRecipe: null,
      charge: 0,
      capacityLevel: 0,
      gearing: 0,
      windBudget: 180,
      status: 'unowned',
    },
  };
}

/** Executors operate exclusively on the player ECS component and shared atomic slot rules. */
export class OpeningSystem {
  public collisionChanged = false;
  private events: OpeningEvent[] = [];
  private usedPrybar = false;
  private researchWork: NonNullable<OpeningView['observations']>['researchWork'] = null;

  public drainEvents(): OpeningEvent[] {
    const events = this.events;
    this.events = [];
    return events;
  }

  private readonly context: OpeningContext;
  private readonly miniFab: MiniFabWork;

  public constructor(context: OpeningContext) {
    this.context = context;
    this.miniFab = new MiniFabWork(context, {
      emit: (event) => this.events.push(event),
      jobId: () => this.id(),
      recipeById: (id) => this.recipeById(id),
      unlocked: (recipe) => this.unlocked(recipe),
      record: (recipe) => this.record(recipe),
    });
    this.state.toolbar ??= emptyToolbar();
    const { recipes, technologies } = this.catalogue;
    validateOpeningCatalogue(recipes, technologies, this.catalogue);
  }

  private get catalogue() {
    return this.context.catalogue ?? LEGACY_OPENING;
  }

  private recipeById(id: string): OpeningRecipe | undefined {
    return this.catalogue.recipes.find((recipe) => recipe.id === id);
  }

  private get player(): SimulationEntity {
    return this.context.player;
  }

  private get state(): OpeningData {
    return this.player.opening!;
  }

  private get bag(): InventoryData {
    return this.player.inventory!;
  }

  private unlocked(recipe: OpeningRecipe): boolean {
    return !!this.context.resources.research[recipe.technology]?.unlocked;
  }

  private id(): string {
    let id: string;
    do {
      id = this.context.allocateId('opening-job');
    } while (this.state.handcraft?.id === id || this.state.minifab.job?.id === id);
    return id;
  }

  private result(reason: CommandResult['reason'] = null): CommandResult {
    return { accepted: reason === null, reason };
  }

  public interrupt(): void {
    this.state.salvage = null;
    this.state.handcraftSuspended = false;
    this.cancelHandcraft();
    this.state.handcraftVisible = false;
    this.context.mark(this.player, true);
  }

  public applyTestingCheckpoint(checkpoint: TestingCheckpointId): CommandResult {
    const plan = planTestingCheckpoint(checkpoint, this.catalogue, this.bag);
    if (!plan) return this.result('capacity');

    const handcraft = this.state.handcraft;
    if (handcraft) {
      const bag = { slots: plan.slots };
      const content = this.catalogue.content;
      const output = handcraftBagOutput(
        this.recipeById(handcraft.recipe)!,
        this.player.equipment!.tool,
      );
      if (
        !planTransaction(bag, [], handcraft.inputs, content) ||
        !planTransaction(bag, [], output, content)
      )
        return this.result('capacity');
    }

    const research = this.context.resources.research;
    for (const technology of plan.technologies) {
      if (research[technology.id]?.unlocked) continue;
      research[technology.id] = {
        consumed: Object.fromEntries(
          technology.costs.map(({ item, quantity }) => [item, quantity]),
        ),
        work: technology.seconds,
        unlocked: true,
      };
    }
    this.state.researchQueue = this.state.researchQueue.filter((id) => !research[id]?.unlocked);
    this.bag.slots = plan.slots;
    this.context.mark(this.player, true);
    return this.result();
  }

  public command(command: OpeningCommand): CommandResult {
    const state = this.state,
      mini = state.minifab;
    const target =
      'target' in command && command.target ? this.context.get(command.target) : undefined;
    switch (command.type) {
      case 'toolbar-swap': {
        const { from, to } = command;
        if (!isToolbarSlot(from) || !isToolbarSlot(to) || from === to)
          return this.result('invalid-request');
        const slots = state.toolbar!.slots;
        [slots[from], slots[to]] = [slots[to], slots[from]];
        break;
      }
      case 'toolbar-assign':
      case 'toolbar-select': {
        const toolbar = state.toolbar!;
        if (!isToolbarSlot(command.slot)) return this.result('invalid-request');
        if (command.type === 'toolbar-select') toolbar.active = command.slot;
        else {
          if (command.requireEmpty && toolbar.slots[command.slot] !== null)
            return this.result('capacity');
          if (
            command.item !== null &&
            (!isPlaceable(command.item) || quantity(this.bag, command.item) < 1)
          )
            return this.result('missing-input');
          toolbar.slots[command.slot] = command.item;
        }
        break;
      }
      case 'salvage':
        if (!command.target) {
          state.salvage = null;
          break;
        }
        if (state.handcraft) return this.result('busy');
        if (!target?.deposit || !this.salvageable(target)) return this.result('out-of-reach');
        if (!target.deposit.quantity) return this.result('depleted');
        if (depositSealed(target.deposit)) return this.result('needs-restoration');
        if (state.salvage?.target !== target.id)
          state.salvage = { target: target.id, remaining: this.salvageDuration() };
        break;
      case 'pickup': {
        if (state.handcraft) return this.result('busy');
        if (
          !target?.pile ||
          !target.transform ||
          !target.pile.quantity ||
          pileDistance(target.transform.position, this.player.transform!.position) > settings.reach
        )
          return this.result('out-of-reach');
        const count = this.fitting(target.pile.item, target.pile.quantity);
        if (!count) return this.result('capacity');
        transact(
          this.bag,
          [],
          [{ item: target.pile.item, quantity: count }],
          this.catalogue.content,
        );
        target.pile.quantity -= count;
        if (target.pile.quantity) this.context.mark(target);
        else this.context.remove(target.id);
        break;
      }
      case 'equip': {
        if (command.item === 'minifab') {
          if (mini.owned) return this.result();
          // The one being made is equipped when it is finished.
          if (state.handcraft?.recipe === 'base-minifab') return this.result('busy');
          if (!transact(this.bag, [{ item: 'minifab', quantity: 1 }], [], this.catalogue.content))
            return this.result('missing-input');
          mini.owned = true;
          this.miniFab.setStatus('idle');
          break;
        }
        if (state.handcraft) return this.result('busy');
        if (command.item !== null && command.item !== 'prybar')
          return this.result('invalid-request');
        const { item } = command;
        const current = this.player.equipment!.tool;
        if (current === item) return this.result();
        if (item && !this.bag.slots.some((slot) => slot?.item === item))
          return this.result('missing-input');
        if (
          !transact(
            this.bag,
            item ? [{ item, quantity: 1 }] : [],
            current ? [{ item: current, quantity: 1 }] : [],
            this.catalogue.content,
          )
        )
          return this.result('capacity');
        this.player.equipment!.tool = item;
        state.salvage = null;
        break;
      }
      case 'unequip': {
        if (command.item === 'prybar') {
          if (state.handcraft) return this.result('busy');
          if (this.player.equipment!.tool !== 'prybar') return this.result('invalid-request');
          if (!transact(this.bag, [], [{ item: 'prybar', quantity: 1 }], this.catalogue.content))
            return this.result('capacity');
          this.player.equipment!.tool = null;
          state.salvage = null;
          break;
        }
        if (command.item !== 'minifab' || !mini.owned) return this.result('invalid-request');
        if (state.handcraft) return this.result('busy');
        // The MiniFab returns to the bag with both buffers; its request and job end.
        if (
          !transact(
            this.bag,
            [],
            [{ item: 'minifab', quantity: 1 }, ...mini.input, ...mini.output],
            this.catalogue.content,
          )
        )
          return this.result('capacity');
        state.minifab = {
          ...newOpening().minifab,
          charge: mini.charge,
          capacityLevel: mini.capacityLevel,
          gearing: mini.gearing,
          windBudget: mini.windBudget,
        };
        break;
      }
      case 'research':
        state.fieldEnabled = command.enabled;
        break;
      case 'research-queue': {
        const { technology } = command;
        const { technologies } = this.catalogue;
        const ledgers = this.context.resources.research;
        if (!technologies.some((entry) => entry.id === technology))
          return this.result('invalid-request');
        const queue = [...state.researchQueue];
        const index = queue.indexOf(technology);
        if (command.action === 'add') {
          if (index !== -1) return this.result('busy');
          queue.push(technology);
        } else if (command.action === 'move') {
          if (
            index === -1 ||
            !Number.isSafeInteger(command.index) ||
            command.index < 0 ||
            command.index >= queue.length
          )
            return this.result('invalid-request');
          queue.splice(index, 1);
          queue.splice(command.index, 0, technology);
        } else {
          const group = researchRemovalGroup(technology, queue, technologies, ledgers);
          if (!group.length || !sameData(group, command.group ?? [technology]))
            return this.result('invalid-request');
          const remaining = queue.filter((id) => !group.includes(id));
          queue.splice(0, queue.length, ...remaining);
        }
        if (!validResearchQueue(queue, technologies, ledgers)) return this.result('locked');
        state.researchQueue = queue;
        if (command.action === 'add')
          ledgers[technology] ??= {
            consumed: {},
            work: 0,
            unlocked: false,
          };
        break;
      }
      case 'handcraft-ui':
        state.handcraftVisible = command.visible;
        state.handcraftSuspended = !!command.suspended;
        if (!command.visible) this.cancelHandcraft();
        break;
      case 'craft': {
        const recipe = this.recipeById(command.recipe);
        if (!recipe || !this.validBatch(recipe, command.quantity))
          return this.result('invalid-request');
        if (!this.unlocked(recipe)) return this.result('locked');
        if (!state.handcraftVisible || state.handcraftSuspended || state.handcraft)
          return this.result('busy');
        if (recipe.id === 'base-minifab' && mini.owned) return this.result('busy');
        if (
          !planTransaction(
            this.bag,
            recipe.inputs,
            handcraftBagOutput(recipe, this.player.equipment!.tool),
            this.catalogue.content,
          )
        )
          return this.result(
            recipe.inputs.every((item) => available(this.bag, item.item) >= item.quantity)
              ? 'capacity'
              : 'missing-input',
          );
        this.beginHandcraft(recipe, command.quantity);
        break;
      }
      case 'minifab': {
        if (!mini.owned) return this.result('locked');
        if (!command.recipe) {
          mini.request = null;
          mini.job = null;
          this.miniFab.returnBuffers();
          this.miniFab.setStatus(
            mini.input.length || mini.output.length ? 'cancelled-retained' : 'idle',
          );
          break;
        }
        const recipe = this.recipeById(command.recipe);
        if (!recipe?.minifab || !this.validBatch(recipe, command.quantity))
          return this.result('invalid-request');
        if (!this.unlocked(recipe) || !this.validChain(recipe)) return this.result('locked');
        if (mini.request || mini.job) return this.result('busy');
        if (
          (mini.input.length && signature(mini.input) !== signature(recipe.inputs)) ||
          mini.output.length
        )
          return this.result('capacity');
        mini.request = { recipe: recipe.id, left: command.quantity };
        this.miniFab.setStatus('requested');
        break;
      }
      case 'wind': {
        if (!mini.owned) return this.result('locked');
        if (!Number.isFinite(command.degrees) || Math.abs(command.degrees) > 120)
          return this.result('invalid-request');
        const accepted = Math.min(Math.abs(command.degrees), mini.windBudget);
        mini.windBudget -= accepted;
        mini.charge = Math.min(
          chargeCapacity(mini.capacityLevel),
          mini.charge +
            (chargeCapacity(mini.capacityLevel) * accepted) / (360 * turnsToFull(mini.gearing)),
        );
        break;
      }
      case 'dismantle': {
        if (state.handcraft) return this.result('busy');
        if (command.item === 'minifab' && mini.owned) {
          // Preflight before cancelling work or touching either buffer.
          if (
            !transact(
              this.bag,
              [],
              [{ item: 'scrap', quantity: 14 }, ...mini.input, ...mini.output],
              this.catalogue.content,
            )
          )
            return this.result('capacity');
          state.minifab = newOpening().minifab;
        } else {
          const item = this.catalogue.content.items[command.item];
          // A filled canister has to be emptied first, so that its water is never lost.
          if (!item || isResourceId(command.item) || command.item === WATER_CANISTER)
            return this.result('invalid-request');
          const equipped = this.player.equipment!.tool === command.item;
          if (!equipped && !quantity(this.bag, command.item)) return this.result('invalid-request');
          if (
            !transact(
              this.bag,
              equipped ? [] : [{ item: command.item, quantity: 1 }],
              [{ item: 'scrap', quantity: item.solidValue }],
              this.catalogue.content,
            )
          )
            return this.result('capacity');
          if (equipped) this.player.equipment!.tool = null;
        }
        this.events.push({ kind: 'materials-recovered', item: command.item });
        break;
      }
    }
    this.context.mark(this.player, true);
    return this.result();
  }

  private validBatch(recipe: OpeningRecipe, count: number): boolean {
    const limit = recipe.outputs[0]
      ? this.catalogue.content.items[recipe.outputs[0].item].stackLimit
      : 1;
    return Number.isSafeInteger(count) && count > 0 && count <= limit;
  }

  private validChain(recipe: OpeningRecipe, visiting = new Set<string>()): boolean {
    if (visiting.has(recipe.id) || !this.unlocked(recipe)) return false;
    const next = new Set(visiting).add(recipe.id);
    return recipe.inputs.every((input) => {
      const precursor = this.catalogue.recipes.find(
        (entry) => entry.minifab && entry.outputs.some((output) => output.item === input.item),
      );
      return !precursor || this.validChain(precursor, next);
    });
  }

  private fitting(item: string, count: number): number {
    const limit = this.catalogue.content.items[item].stackLimit;
    return Math.min(
      count,
      this.bag.slots.reduce(
        (space, slot) =>
          space + (slot === null ? limit : slot.item === item ? limit - slot.quantity : 0),
        0,
      ),
    );
  }

  private salvageDuration(): number {
    return this.player.equipment!.tool === 'prybar'
      ? settings.prybarSalvageSeconds
      : settings.handSalvageSeconds;
  }

  private beginHandcraft(recipe: OpeningRecipe, unitsLeft: number): void {
    transact(this.bag, recipe.inputs, [], this.catalogue.content);
    this.state.salvage = null;
    this.state.handcraft = {
      id: this.id(),
      recipe: recipe.id,
      remaining: personalWorkSeconds(recipe),
      inputs: copy(recipe.inputs),
      unitsLeft,
    };
  }

  private cancelHandcraft(): void {
    const job = this.state.handcraft;
    if (!job) return;
    if (!transact(this.bag, [], job.inputs, this.catalogue.content))
      throw new Error('Handcraft refund capacity invariant violated');
    this.state.handcraft = null;
    this.events.push({ kind: 'handcraft-ended', recipe: job.recipe, reason: 'cancelled' });
  }

  private record(recipe: OpeningRecipe): void {
    for (const output of recipe.outputs)
      this.context.resources.productionTotals[output.item] =
        (this.context.resources.productionTotals[output.item] ?? 0) + output.quantity;
    if (recipe.id === 'base-minifab')
      this.context.resources.productionTotals['minifab'] =
        (this.context.resources.productionTotals['minifab'] ?? 0) + 1;
  }

  private handcraft(delta: number): void {
    const job = this.state.handcraft;
    if (!job || this.state.handcraftSuspended) return;
    if (!this.state.handcraftVisible) {
      this.cancelHandcraft();
      return;
    }
    job.remaining = Math.max(0, job.remaining - delta);
    if (job.remaining > 1e-9) return;
    const recipe = this.recipeById(job.recipe)!;
    const bagOutput = handcraftBagOutput(recipe, this.player.equipment!.tool);
    const equipFirst = recipe.outputs.length > 0 && bagOutput.length === 0;
    if (!transact(this.bag, [], bagOutput, this.catalogue.content))
      throw new Error('Handcraft output capacity invariant violated');
    if (equipFirst) this.player.equipment!.tool = 'prybar';
    if (recipe.id === 'base-minifab') {
      this.state.minifab.owned = true;
      this.miniFab.setStatus('idle');
    }
    this.record(recipe);
    this.state.handcraft = null;
    const left = job.unitsLeft - 1;
    if (
      left &&
      planTransaction(
        this.bag,
        recipe.inputs,
        handcraftBagOutput(recipe, this.player.equipment!.tool),
        this.catalogue.content,
      )
    )
      this.beginHandcraft(recipe, left);
    else
      this.events.push({
        kind: 'handcraft-ended',
        recipe: recipe.id,
        reason: left ? 'stock-or-space' : 'completed',
      });
  }

  /** Whether the player stands close enough to the deposit to work on it. */
  private salvageable({ id, transform }: SimulationEntity): boolean {
    const { grid, deposits } = this.context.definition;
    const authored = deposits.find((deposit) => deposit.id === id);
    if (!authored || !transform) return false;
    const deposit = { ...authored, position: transform.position };
    return depositDistance(grid, deposit, this.player.transform!.position) <= settings.reach + 1e-9;
  }

  private salvage(delta: number): void {
    const task = this.state.salvage;
    if (!task) return;
    const target = this.context.get(task.target);
    if (!target?.deposit?.quantity || !this.salvageable(target) || this.state.handcraft) {
      this.state.salvage = null;
      this.events.push({ kind: 'salvage-attention', reason: 'range-or-depleted' });
      return;
    }
    task.remaining -= delta;
    if (task.remaining > 1e-9) return;
    const resource = target.deposit.kind;
    if (resource === 'scrap' && this.player.equipment!.tool === 'prybar') this.usedPrybar = true;
    const count = this.fitting(resource, 1);
    if (count) transact(this.bag, [], [{ item: resource, quantity: 1 }], this.catalogue.content);
    else {
      const position = this.player.transform!.position;
      const pile = Array.from(this.context.piles).find(
        (entity) =>
          entity.pile?.item === resource &&
          entity.transform &&
          pileDistance(position, entity.transform.position) <= settings.groundMergeRadius,
      );
      if (pile?.pile) {
        pile.pile.quantity++;
        this.context.mark(pile);
      } else
        this.context.add({
          id: this.id(),
          kind: 'pile',
          pile: { item: resource, quantity: 1 },
          transform: { position: { ...position }, facing: 0, moving: false, sprinting: false },
        });
      this.events.push({ kind: 'salvage-attention', reason: 'bag-full' });
    }
    target.deposit.quantity--;
    this.context.resources.extractionTotals[resource] =
      (this.context.resources.extractionTotals[resource] ?? 0) + 1;
    this.context.mark(target);
    task.remaining = this.salvageDuration();
    if (!target.deposit.quantity) {
      this.state.salvage = null;
      this.collisionChanged = true;
    }
  }

  private research(delta: number, labs: readonly ResearchSource[]): void {
    const state = this.state;
    this.researchWork = null;
    const head = state.researchQueue[0];
    if (!head) return;
    const work = { technology: head, field: false, lab: false };
    const sources: ResearchSource[] = [...labs];
    if (state.fieldEnabled)
      sources.push({ id: 'player-field', kind: 'field', inventory: this.bag, rate: 1 });
    const completed = advanceResearch(
      state.researchQueue,
      this.context.resources.research,
      sources.map((source) => ({
        ...source,
        onWork: (seconds) => {
          if (seconds > 0) work[source.kind] = true;
          source.onWork?.(seconds);
        },
      })),
      delta,
      this.catalogue.technologies,
      this.catalogue.content,
    );
    if (work.field || work.lab) this.researchWork = work;
    if (completed) this.events.push({ kind: 'research-completed', technology: completed });
  }

  public step(delta: number, factories: () => readonly ResearchSource[] = () => []): void {
    this.collisionChanged = false;
    this.state.minifab.windBudget = Math.min(
      180,
      this.state.minifab.windBudget + settings.maxDegreesPerSecond * delta,
    );
    if (this.player.transform!.moving) this.state.moved = true;
    this.handcraft(delta);
    this.salvage(delta);
    this.miniFab.step(delta);
    this.research(delta, factories());
    this.context.mark(this.player, true);
  }

  public view(includeObservations = false): OpeningView {
    return structuredClone({
      contentVersion: this.catalogue.content.version,
      ...(includeObservations
        ? {
            observations: {
              resumed: !!this.context.resumed,
              usedPrybar: this.usedPrybar,
              completedMiniFabRequest: this.miniFab.completedRequest,
              researchWork: this.researchWork,
            },
          }
        : {}),
      state: this.state,
      bag: this.bag,
      tool: this.player.equipment!.tool,
      ledgers: this.context.resources.research,
      extracted: this.context.resources.extractionTotals,
    });
  }
}
