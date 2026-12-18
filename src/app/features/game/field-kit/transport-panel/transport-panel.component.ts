import { Component, computed, linkedSignal, signal } from '@angular/core';
import { form, FormField } from '@angular/forms/signals';
import {
  CONVEYOR_TURNS,
  materialPorts,
  transportCapacity,
  uniqueTransportFilters,
} from '@content/transport';
import { OPENING_CONTENT } from '@content/opening';
import {
  ANY_TRANSPORT_FILTER,
  type ConveyorTurn,
  type MaterialPort,
  type TransportData,
} from '@contracts/transport';
import type { FactoryCommand } from '@contracts/factory';
import { OpeningPanel } from '../opening-panel';
import { HelpHint } from '@app/shared/help-hint/help-hint';

const TRANSPORT_STATUS: Readonly<Record<TransportData['status'], string>> = {
  idle: 'Idle',
  moving: 'Moving',
  blocked: 'Blocked',
  disconnected: 'Not connected',
  incompatible: 'Item not accepted',
};

@Component({
  imports: [FormField, HelpHint],
  selector: 'app-transport-panel',
  styleUrl: './transport-panel.component.scss',
  templateUrl: './transport-panel.component.html',
})
export class TransportPanelComponent extends OpeningPanel {
  public readonly world = this.runtime.world;
  public readonly selected = computed(() => {
    const detail = this.runtime.inspection();
    return detail?.id === this.runtime.selectedEntityId() ? detail.entity : null;
  });
  public readonly capacity = computed(() =>
    transportCapacity(this.selected()?.building?.buildingId ?? 'conveyor'),
  );
  public readonly turns = CONVEYOR_TURNS;
  public readonly filterPorts = ['left', 'right', 'front'] as const;
  public readonly anyFilter = ANY_TRANSPORT_FILTER;
  public readonly items = Object.keys(OPENING_CONTENT.items).sort();
  public readonly portNames: Record<MaterialPort, string> = {
    front: 'Front',
    back: 'Back',
    'back-2': 'Back 2',
    left: 'Left',
    right: 'Right',
  };
  public readonly ports = computed(() => {
    const e = this.selected();
    return e?.building
      ? materialPorts(e.building.buildingId, e.transport?.turn)
      : { input: [], output: [] };
  });
  public readonly inputNames = computed(() =>
    this.ports()
      .input.map((port) => this.portNames[port])
      .join(', '),
  );
  public readonly outputNames = computed(() =>
    this.ports()
      .output.map((port) => this.portNames[port])
      .join(', '),
  );
  private readonly configuration = computed(
    () => {
      const e = this.selected(),
        t = e?.transport;
      return {
        id: e?.id ?? '',
        turn: t?.turn ?? 'straight',
        left: t?.filters[0] ?? '',
        right: t?.filters[1] ?? '',
        front: t?.filters[2] ?? '',
      };
    },
    {
      equal: (a, b) =>
        a.id === b.id &&
        a.turn === b.turn &&
        a.left === b.left &&
        a.right === b.right &&
        a.front === b.front,
    },
  );
  public readonly config = linkedSignal(() => this.configuration());
  public readonly configFields = form(this.config);
  public readonly connections = computed(
    () =>
      this.world()?.factory?.transport?.connections.filter(
        (c) => c.from === this.selected()?.id || c.to === this.selected()?.id,
      ) ?? [],
  );
  public readonly validFilters = computed(() =>
    uniqueTransportFilters(this.filterPorts.map((port) => this.config()[port] || null)),
  );
  public readonly notice = signal('');
  public readonly portHelp = computed(() =>
    this.selected()?.transport
      ? 'Turquoise arrows mark inputs and amber arrows mark outputs. Facing ports across a shared tile edge connect automatically. If stock is waiting, check the destination’s filters, recipe and free buffer space.'
      : 'Turquoise arrows mark inputs and amber arrows mark outputs. Facing ports across a shared tile edge connect automatically.',
  );
  private readonly status = computed(() => this.selected()?.transport?.status ?? 'idle');
  public readonly statusLabel = computed(() => TRANSPORT_STATUS[this.status()]);
  public readonly statusTone = computed(() =>
    this.status() === 'moving'
      ? 'ok'
      : this.status() === 'blocked' || this.status() === 'incompatible'
        ? 'alert'
        : 'idle',
  );
  public readonly statusIcon = computed(() =>
    this.statusTone() === 'ok'
      ? '/assets/ui/kit/v1/hud-clear-ok.svg'
      : this.statusTone() === 'alert'
        ? '/assets/ui/kit/v1/hud-alert.svg'
        : null,
  );
  public readonly laneContents = computed(() =>
    [0, 1, 2].map((lane) => ({
      lane,
      items: this.materials(
        [
          ...new Set(
            (this.selected()?.transport?.units ?? [])
              .filter((u) => u.lane === lane)
              .map((u) => u.item),
          ),
        ].map((item) => ({
          item,
          quantity:
            this.selected()?.transport?.units.filter((u) => u.lane === lane && u.item === item)
              .length ?? 0,
        })),
      ),
      count: this.selected()?.transport?.units.filter((u) => u.lane === lane).length ?? 0,
    })),
  );

  public send(command: FactoryCommand): void {
    this.runtime.requestWorkExit(() => {
      const result = this.runtime.command(command);
      this.notice.set(
        result.status === 'queued'
          ? 'Request queued; completion or rejection appears in notifications.'
          : 'Transport controls are unavailable while suspended.',
      );
    });
  }

  public configure(): void {
    const target = this.selected()?.id,
      c = this.config();
    if (target && this.validFilters())
      this.send({
        type: 'transport-configure',
        target,
        turn: c.turn as ConveyorTurn,
        filters: [c.left || null, c.right || null, c.front || null],
      });
  }

  public endpoint(id: string): string {
    const building = this.world()?.buildings.find((b) => b.id === id);
    return building
      ? `${this.name(building.buildingId)} · ${building.cell.column + 1}, ${building.cell.row + 1}`
      : 'Removed equipment';
  }
}
