import type { DepositView, WorldView } from '@contracts/world';
import type { OpeningMachineSummary } from '@contracts/factory';
import { ITEM_NAMES, OPENING_SETTINGS } from '@content/opening';
import { catalogueFor, type MaterialGoal, type OpeningDestination } from './opening-plan';
import { activeResearchStatus } from './research-status';
import type { WorldGuidance } from '@contracts/game-client';

export interface GuideObjective {
  readonly title: string;
  readonly instruction: string;
  readonly reason?: string;
  readonly action?: OpeningDestination;
  readonly goal?: MaterialGoal;
  readonly progress?: { readonly value: number; readonly total: number; readonly label: string };
  readonly completed?: string;
  readonly marker?: WorldGuidance;
}

export interface GuideControls {
  readonly move: string;
  readonly salvage: string;
  readonly toggle: string;
  readonly build: string;
  readonly rotate: string;
  readonly confirm: string;
  readonly interact: string;
  readonly help?: string;
}

/** The next objective. `depositDistance` gives the metres from the player to a deposit. */
export function guideStep(
  world: WorldView | null,
  depositDistance: (deposit: DepositView) => number,
  controls?: GuideControls,
): GuideObjective {
  const opening = world?.opening;
  if (!world || !opening)
    return { title: 'Find your footing', instruction: 'Approach a live scrap deposit.' };

  const catalogue = catalogueFor(world);
  const evidence = world.factory?.opening;

  const unlocked = (id: string) => !!opening.ledgers[id]?.unlocked;

  const placed = (id: string) => world.buildings.some((building) => building.buildingId === id);

  const stock = (item: string) => world.inventory[item] ?? 0;

  const history = (item: string) => world.productionTotals[item] ?? 0;

  const extractor = evidence?.extractor;
  const recycler = evidence?.recycler;
  const wind = unlocked('wind-power') || opening.state.researchQueue.includes('wind-power');
  const solar = unlocked('solar-power') || opening.state.researchQueue.includes('solar-power');
  const generator =
    placed('solar-panel') || stock('solar-panel') || (solar && !wind)
      ? 'solar-panel'
      : 'wind-turbine';
  const extractionGoal = { kind: 'workshop', stage: 'extraction', generator } as const;
  const lineGoal = { kind: 'workshop', stage: 'line', generator } as const;
  const miniGoal = { kind: 'workshop', stage: 'minifab' } as const;

  const research = (id: string, reason: string, goal?: MaterialGoal): GuideObjective => {
    const tech = catalogue.technologies.find((t) => t.id === id)!;
    const position = opening.state.researchQueue.indexOf(id);
    const missing = tech.requires.find(
      (required) => !unlocked(required) && !opening.state.researchQueue.includes(required),
    );
    if (missing) return research(missing, reason, goal);
    const instruction =
      position === 0
        ? activeResearchStatus(world, tech)
        : position > 0
          ? 'Queued. Earlier research must finish first.'
          : `Queue ${tech.name}.`;
    return {
      title: `Research ${tech.name}`,
      instruction,
      reason,
      action: { kind: 'research', id },
      progress:
        position === 0
          ? { value: opening.ledgers[id]?.work ?? 0, total: tech.seconds, label: 'Research work' }
          : undefined,
      goal,
    };
  };

  const craft = (
    id: string,
    title: string,
    reason: string,
    goal?: MaterialGoal,
  ): GuideObjective => {
    const recipe = catalogue.recipes.find((entry) => entry.id === id)!;
    if (!unlocked(recipe.technology)) return research(recipe.technology, reason, goal);
    return {
      title,
      instruction:
        opening.state.minifab.owned && recipe.minifab
          ? `Request ${recipe.name} from the MiniFab.`
          : `Handcraft ${recipe.name}.`,
      reason,
      action: { kind: 'craft', id, quantity: 1 },
      goal,
    };
  };

  const toolbar = opening.state.toolbar;

  const assignment = (id: string) => toolbar?.slots.findIndex((item) => item === id) ?? -1;

  const build = (id: string, title: string, reason: string, goal: MaterialGoal): GuideObjective => {
    if (!stock(id)) return craft('assemble-' + id, title, reason, goal);
    const slot = assignment(id);
    return {
      title,
      instruction:
        slot < 0
          ? `Assign ${ITEM_NAMES[id]} to the toolbar.`
          : toolbar?.active !== slot
            ? `Select toolbar slot ${slot + 1}.`
            : `Place ${ITEM_NAMES[id]} using the build preview.`,
      reason: `${reason} Use ${controls?.build ?? 'Build'}, ${controls?.rotate ?? 'Rotate'} and ${controls?.confirm ?? 'Confirm'}.`,
      action: slot < 0 ? { kind: 'inventory', item: id } : undefined,
      marker: { kind: 'placement', item: id },
      goal,
    };
  };

  const salvage = (): Pick<GuideObjective, 'instruction' | 'marker'> => {
    let nearest = Infinity;
    let target: string | undefined;
    for (const deposit of world.deposits) {
      if (deposit.kind !== 'scrap' || deposit.quantity <= 0) continue;
      const distance = depositDistance(deposit);
      if (distance >= nearest) continue;
      nearest = distance;
      target = deposit.id;
    }
    if (!target) return { instruction: 'Look for another scrap deposit.' };
    return {
      marker: { kind: 'targets', markers: [{ entity: target }] },
      instruction:
        nearest > OPENING_SETTINGS.reach + 1e-9
          ? `Approach live scrap · ${Math.ceil(nearest)} m.`
          : 'Salvage the scrap deposit.',
    };
  };

  const salvageHelp = `Move with ${controls?.move ?? 'Move'}. Hold ${controls?.salvage ?? 'Salvage'} or use ${controls?.toggle ?? 'Toggle salvage'} to gather scrap.`;

  const wire = (
    machine: OpeningMachineSummary,
    label: string,
    goal: MaterialGoal,
  ): GuideObjective =>
    stock('power-connection')
      ? {
          title: `Power the ${label}`,
          instruction:
            assignment('power-connection') < 0
              ? 'Assign the power connection to the toolbar.'
              : `Connect a generator to the ${label}.`,
          reason: `Select the cable slot and use ${controls?.build ?? 'Build'}. Use ${controls?.confirm ?? 'Confirm'} on the two power terminals.`,
          action:
            assignment('power-connection') < 0
              ? { kind: 'inventory', item: 'power-connection' }
              : undefined,
          marker: {
            kind: 'targets',
            markers: [
              { entity: machine.id, port: 'power' },
              ...world.buildings
                .filter((item) => item.buildingId === generator)
                .slice(0, 1)
                .map((item) => ({ entity: item.id, port: 'power' as const })),
            ],
          },
          goal,
        }
      : craft(
          'assemble-power-connection',
          `Make a cable for the ${label}`,
          'The power connection is a crafted placeable.',
          goal,
        );

  const status = (
    machine: OpeningMachineSummary,
    label: string,
    goal: MaterialGoal,
  ): GuideObjective | null => {
    if (machine.status === 'depleted')
      return {
        title: 'Find a live scrap deposit',
        instruction: 'Move the extractor to a deposit with scrap remaining.',
        goal,
      };
    if (machine.status === 'disabled')
      return {
        title: `Enable the ${label}`,
        instruction: `Use ${controls?.interact ?? 'Interact'} nearby to open its controls and enable it.`,
        goal,
      };
    if (machine.status === 'blocked')
      return {
        title: `Clear the ${label} output`,
        instruction: `Use ${controls?.interact ?? 'Interact'} to open the machine and collect its output.`,
        goal,
      };
    if (
      machine.status === 'no-power' ||
      (machine.requested > 0 && machine.allocated < machine.requested)
    ) {
      if (
        !world.factory?.connections.some(
          (edge) => edge.from === machine.id || edge.to === machine.id,
        )
      )
        return wire(machine, label, goal);
      return {
        title: `Check power to the ${label}`,
        instruction: `Check supply · ${Math.round(machine.allocated)}/${Math.round(machine.requested)} W.`,
        reason: 'Solar depends on daylight. Weather can reduce either source.',
        action: { kind: 'factory' },
        goal,
      };
    }
    return null;
  };

  if (world.factory?.environment?.completed)
    return {
      title: 'Restoration checkpoint complete',
      completed: 'Land and water restored',
      instruction:
        'Every land and water cell reached full health. Keep experimenting with the factory.',
    };
  if (unlocked('greenhouse') || placed('greenhouse'))
    return {
      title: world.factory?.environment?.landscapeHealth
        ? 'Restore land around your factory'
        : 'Restore every land and water cell',
      instruction: 'Supply powered greenhouses with clean water.',
      action: { kind: 'factory' },
    };
  if (
    unlocked('water-treatment') ||
    unlocked('storage') ||
    placed('water-pump') ||
    unlocked('sorting-logistics')
  )
    return {
      title: 'Bring water to the land',
      instruction: 'Connect clean water to a greenhouse.',
      reason: 'Research Energy storage and Water treatment, then Greenhouse restoration.',
    };
  if (unlocked('laboratory-research') || placed('laboratory'))
    return research(
      'sorting-logistics',
      'Sorters direct mixed recycler output into useful material streams.',
    );

  const advanced =
    !!extractor ||
    !!recycler ||
    placed('wind-turbine') ||
    placed('solar-panel') ||
    ['extraction', 'wind-power', 'solar-power', 'mixed-recycling'].some(unlocked);
  if (!advanced && !opening.state.minifab.owned && !history('minifab')) {
    const progressed =
      unlocked('material-recovery') ||
      unlocked('mechanical-assembly') ||
      unlocked('electrical-assembly');
    if (!progressed && !history('prybar') && !opening.tool && !stock('prybar')) {
      const tool = catalogue.recipes.find((entry) => entry.id === 'scrap-prybar')!;
      const toolTech = catalogue.technologies.find((entry) => entry.id === tool.technology)!;
      const payment = unlocked(tool.technology)
        ? 0
        : toolTech.costs[0].quantity - (opening.ledgers[tool.technology]?.consumed['scrap'] ?? 0);
      const remaining = Math.max(
        0,
        payment +
          tool.inputs[0].quantity -
          stock('scrap') -
          (opening.state.handcraft?.recipe === tool.id ? tool.inputs[0].quantity : 0),
      );
      const committed = opening.state.handcraft?.recipe === tool.id;
      if (committed)
        return {
          title: 'Finish the prybar',
          instruction: 'Keep Crafting open until the prybar is complete.',
          reason: 'Your first prybar equips automatically.',
        };
      if (
        payment > 0 &&
        stock('scrap') >= payment &&
        !opening.state.researchQueue.includes(tool.technology)
      )
        return research(
          tool.technology,
          `${remaining} more scrap for research and crafting. You can salvage while Field Research runs.`,
        );
      if ((!opening.state.moved && !opening.extracted['scrap']) || remaining > 0)
        return {
          title: 'Gather scrap for your first prybar',
          ...salvage(),
          instruction: `${salvage().instruction} Hold ${controls?.help ?? 'H'} for controls.`,
          reason: `${salvageHelp} The prybar makes salvage faster.`,
          progress: {
            value: Math.max(0, toolTech.costs[0].quantity + tool.inputs[0].quantity - remaining),
            total: toolTech.costs[0].quantity + tool.inputs[0].quantity,
            label: 'Scrap for research and the prybar',
          },
        };
      return craft(
        tool.id,
        'Craft and equip the prybar',
        'Crafting the first prybar equips it automatically.',
      );
    }
    if (!progressed && !opening.tool && stock('prybar'))
      return {
        title: 'Equip the prybar',
        instruction: 'Move your prybar to the tool slot.',
        action: { kind: 'inventory', item: 'prybar' },
      };
    if (
      !progressed &&
      opening.tool &&
      opening.observations &&
      !opening.observations.resumed &&
      !opening.observations.usedPrybar
    )
      return {
        title: 'Try your prybar',
        ...salvage(),
        reason: `${salvageHelp} With the prybar, scrap takes one second to extract.`,
      };
    if (!unlocked('material-recovery'))
      return research('material-recovery', 'Recover plates and wire for your first workshop.');
    for (const [recipe, item, label] of [
      ['metal-plate', 'plate', 'metal plates'],
      ['recovered-wire', 'wire', 'recovered wire'],
      ['mechanical-part', 'mechanical-part', 'mechanical parts'],
      ['electrical-part', 'electrical-part', 'electrical parts'],
    ])
      if (!history(item))
        return craft(
          recipe,
          `Make ${label}`,
          'These are ingredients for personal and factory equipment.',
        );
    return craft(
      'base-minifab',
      'Assemble your Mini Fabricator',
      'It crafts in the background and makes compatible precursors.',
      miniGoal,
    );
  }
  if (
    !advanced &&
    opening.state.minifab.owned &&
    opening.observations &&
    !opening.observations.resumed &&
    !opening.observations.completedMiniFabRequest &&
    !opening.state.researchQueue.some((id) =>
      ['electrical-engineering', 'extraction', 'wind-power', 'solar-power'].includes(id),
    ) &&
    !unlocked('electrical-engineering')
  ) {
    const request = opening.state.minifab.request;
    return {
      title: 'Run your first MiniFab request',
      instruction: request
        ? 'Keep exploring while the MiniFab completes your request.'
        : 'Request a mechanical part and return to the world.',
      reason: 'The MiniFab makes missing plates first and runs without power. Winding is optional.',
      action: { kind: 'craft', id: request?.recipe ?? 'mechanical-part', quantity: 1 },
    };
  }

  if (!placed('wind-turbine') && !placed('solar-panel'))
    return build(
      generator,
      'Build a renewable workshop',
      'Wind is usually steady; solar needs daylight. The extractor and recycler each draw 120 W.',
      extractionGoal,
    );
  if (!extractor && (evidence || !placed('extractor')))
    return build(
      'extractor',
      'Build an extractor',
      'Any tile under its 3 × 3 footprint can claim a live scrap deposit.',
      extractionGoal,
    );
  if (extractor && !evidence?.extractedScrap && !extractor.hasOutput) {
    const problem = status(extractor, 'extractor', extractionGoal);
    if (problem) return problem;
    return {
      title: 'Wait for extracted scrap',
      instruction: 'Let the connected extractor finish its first cycle.',
      goal: extractionGoal,
    };
  }
  if (
    extractor?.hasOutput &&
    !recycler &&
    !evidence?.deliveredScrap &&
    !evidence?.collectedExtractorOutput
  )
    return {
      title: 'Collect your first extracted scrap',
      instruction: `Use ${controls?.interact ?? 'Interact'} next to the extractor and collect its output.`,
      reason:
        'The buffer holds produced scrap until you collect it or an attached machine takes it.',
      goal: lineGoal,
    };
  const beltTech = catalogue.technologies.some((technology) => technology.id === 'basic-logistics');
  const finished = evidence?.recycledDeliveredScrap || evidence?.resumedWorkingLine;
  if (finished) {
    if (recycler?.hasOutput && !evidence.collectedRecyclerOutput)
      return {
        title: 'Collect your first recycler output',
        instruction:
          'Inspect the recycler and collect the mixed output. Later you can use sorters to empty its buffer automatically.',
      };
    return {
      title: 'Expand your workshop',
      completed: 'Extractor-to-recycler line running',
      instruction: 'Choose the next workshop research.',
      action: unlocked('basic-fabrication')
        ? { kind: 'research', id: 'medium-fabrication' }
        : { kind: 'research', id: 'basic-fabrication' },
    };
  }
  if (!recycler && !placed('recycler'))
    return build(
      'recycler',
      'Build a mixed-output recycler',
      'Feed scrap from the extractor for plates, wire and returned scrap.',
      lineGoal,
    );
  if (recycler) {
    const problem = status(recycler, 'recycler', lineGoal);
    if (problem) return problem;
    if (
      !world.factory?.connections.some(
        (edge) => edge.from === recycler.id || edge.to === recycler.id,
      )
    )
      return wire(recycler, 'recycler', lineGoal);
  }
  const direct =
    extractor &&
    recycler &&
    world.factory?.transport?.connections.some(
      (edge) => edge.from === extractor.id && edge.to === recycler.id,
    );
  if (!direct && !evidence?.deliveredScrap && beltTech && !placed('conveyor'))
    return build(
      'conveyor',
      'Lay the first belt',
      'Point the belt toward the recycler input. Adjacent facing ports connect automatically, with no cable needed for belts.',
      lineGoal,
    );
  return {
    title: 'Run the extractor-to-recycler line',
    instruction: 'Face the extractor output toward the recycler input.',
    marker:
      extractor && recycler
        ? {
            kind: 'targets',
            markers: [
              { entity: extractor.id, port: 'output' },
              { entity: recycler.id, port: 'input' },
            ],
          }
        : undefined,
    reason: beltTech
      ? 'One assembled conveyor batch provides two pieces. Adjacent machines can also connect directly.'
      : 'This workshop can start with a direct connection. Conveyor research comes later, after laboratory research.',
    goal: lineGoal,
  };
}

export interface FieldManualTopic {
  readonly id: string;
  readonly title: string;
  /** Item sprite shown beside the topic name. */
  readonly icon: string;
  readonly points: readonly string[];
}

export const FIELD_MANUAL: readonly FieldManualTopic[] = [
  {
    id: 'basics',
    title: 'Move, salvage and build',
    icon: 'prybar',
    points: [
      'Review or rebind movement, orbit, salvage, interact and build in Controls. Hold the button named beside Controls on the screen to show the controls overlay.',
      'Approach live scrap to salvage it.',
      'Interact with a nearby machine to inspect it.',
      'Assign crafted placeables from the inventory grid, select their toolbar slot, rotate and build.',
    ],
  },
  {
    id: 'crafting',
    title: 'Crafting and the MiniFab',
    icon: 'mini-fabricator',
    points: [
      'Handcrafting requires its panel to stay open. Leaving asks before cancelling unfinished work: completed items remain and the unfinished unit returns its original inputs.',
      'Research grants recipes, not free equipment.',
      'The MiniFab uses bag stock for requested precursors and keeps one-operation buffers. Collect output or clear retained inputs when full.',
      'Winding with the pointer, arrow keys or right stick gives an optional local boost; empty charge never stops baseline crafting.',
    ],
  },
  {
    id: 'research',
    title: 'Research payments and shared work',
    icon: 'research-kit',
    points: [
      'Field Research pays from available bag stock; labs pay from their own input buffers. Contributed materials are spent permanently.',
      'Field work and powered, supplied labs advance one shared queue. Field Research starts enabled.',
      'Queue a technology when its prerequisites are complete or planned earlier in the queue.',
      'Reordering or removing a technology retains its payments and partial work; queue it again to resume.',
    ],
  },
  {
    id: 'machines',
    title: 'Machine and transport recovery',
    icon: 'recycler',
    points: [
      'Interact with any machine you can see to inspect it, and move within two metres to use its controls. The Factory tab lists every machine that needs attention and can locate it.',
      'A machine’s inspector states what it uses and makes in a minute at full power. Match one machine’s output to what the next machines use.',
      'Missing input: load the selected recipe’s materials. No power: connect a generator and check supply and demand.',
      'Blocked: collect output or make room downstream. Disabled: enable the machine.',
      'Idle: choose a researched recipe supported by its input count. Depleted: use another deposit.',
      'Facing material ports connect automatically. Belts need no power. Power cables require two selected endpoints.',
      'Power pylons carry power up to 40 metres. With a power connection in the bag, each new pylon joins the nearest one; wire machines to the base of a pylon.',
      'Facing water ports connect automatically. Pipes carry water between them.',
      'Sorters try matching item filters first, then Any exits for unmatched items or overflow.',
      'Deconstruct mode returns a building to your bag with everything it holds, plus its power cables. Water in it goes back to its sources.',
    ],
  },
  {
    id: 'environment',
    title: 'Water, weather and peaceful restoration',
    icon: 'greenhouse',
    points: [
      'Solar varies with daylight. Rain reduces solar output and increases wind output. A Dunkelflaute reduces both.',
      'Batteries store surplus, and shortages slow or pause work.',
      'Coal starts and stops slowly, needs fuel and water, and causes local emissions. Untreated water increases emissions.',
      'Supply greenhouses with clean water to restore nearby land. Return treated water to improve lake quality.',
    ],
  },
  {
    id: 'saves',
    title: 'Pause, save, recover and transfer',
    icon: 'item-storage',
    points: [
      'Menu pauses; hidden games do not advance and there is no offline production.',
      'Autosaves commit every two active minutes, retaining five auto and three manual revisions per run. An in-flight write is not yet saved.',
      'Use recovery to select a valid older revision; loading alone does not overwrite history.',
      'Validate and import a backup as a distinct run, then activate it deliberately. Download current progress works even when browser storage fails.',
      'Each browser profile and hosting origin owns separate saves; export JSON to transfer or protect against cleared site data.',
    ],
  },
];
