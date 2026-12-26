import { Component, computed, output } from '@angular/core';
import { isItemStorage } from '@contracts/factory';
import { MACHINES, isMachineKind } from '@content/factory';
import { hasPowerTerminal } from '@content/machinery-spatial';
import { ItemSprite } from '@app/shared/item-sprite/item-sprite';
import { HelpHint } from '@app/shared/help-hint/help-hint';
import { OpeningPanel } from '../../field-kit/opening-panel';
import { MACHINE_ADVICE, machineAdvice } from '../../field-kit/machine-advice';
import { machineNetwork, machinesOnNetwork, machineStatusLine } from './machine-status';

const ICONS = {
  ok: '/assets/ui/kit/v1/hud-clear-ok.svg',
  alert: '/assets/ui/kit/v1/hud-alert.svg',
} as const;

/**
 * The inspector's status header: state badge with its reason, the next action, power draw on
 * the machine's wired network, and the enable switch. Every line keeps its height in every state.
 */
@Component({
  selector: 'app-inspection-status',
  imports: [ItemSprite, HelpHint],
  templateUrl: './inspection-status.component.html',
  styleUrl: './inspection-status.component.scss',
})
export class InspectionStatusComponent extends OpeningPanel {
  /** Asks the parent to switch the machine on (true) or off (false). */
  public readonly enabledChange = output<boolean>();

  public readonly adviceExamples = Object.values(MACHINE_ADVICE);
  private readonly detail = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.runtime.machineInspectionId() && detail.entity.machine
      ? detail
      : null;
  });
  public readonly entity = computed(() => this.detail()?.entity ?? null);
  private readonly kind = computed(() => this.entity()?.building?.buildingId);
  public readonly isStorage = computed(() => isItemStorage(this.kind()));
  /** A pylon only carries cables, so there is nothing to switch off. */
  public readonly switchable = computed(() => this.kind() !== 'power-pylon');
  public readonly network = computed(() =>
    machineNetwork(this.runtime.world()?.factory?.networks, this.entity()?.id),
  );
  public readonly status = computed(() => {
    const entity = this.entity();
    if (!entity) return null;
    const recipe = this.recipes.find((entry) => entry.id === entity.machine?.recipe);
    const line = machineStatusLine(
      entity,
      this.network(),
      recipe,
      (item) => this.name(item),
      this.detail()?.flow,
    );
    return {
      ...line,
      icon: line.tone === 'idle' ? null : ICONS[line.tone],
    };
  });
  public readonly advice = computed(() => machineAdvice(this.entity(), this.runtime.world()));
  public readonly drawsPower = computed(() => {
    const kind = this.kind();
    return isMachineKind(kind) && MACHINES[kind].watts > 0;
  });
  public readonly wired = computed(() => {
    const kind = this.kind();
    return !!kind && hasPowerTerminal(kind);
  });
  public readonly networkLabel = computed(() => {
    const network = this.network();
    if (!network) return 'Not wired to a power source';
    const machines = machinesOnNetwork(network.network, this.runtime.world()?.buildings);
    return `${network.name} · ${machines === 1 ? '1 machine' : `${machines} machines`}`;
  });

  public watts(value: number): string {
    return `${Math.round(Math.max(0, value))}`;
  }
}
