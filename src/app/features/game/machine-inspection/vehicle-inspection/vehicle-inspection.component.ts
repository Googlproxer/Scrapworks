import { Component, computed, input, output } from '@angular/core';
import type { ReadonlyData } from '@contracts/readonly-data';
import type { VehicleData } from '@contracts/vehicle';
import type { WorldCommand } from '@contracts/world';
import { OpeningPanel } from '../../field-kit/opening-panel';
import {
  MachineBufferTransferComponent,
  type TransferBuffers,
} from '../machine-buffer-transfer/machine-buffer-transfer.component';

const noSlots: readonly null[] = [];

/** A parked or driven vehicle: seat controls, a free flip, and its cargo hold beside the bag. */
@Component({
  selector: 'app-vehicle-inspection',
  imports: [MachineBufferTransferComponent],
  templateUrl: './vehicle-inspection.component.html',
  styleUrl: './vehicle-inspection.component.scss',
})
export class VehicleInspectionComponent extends OpeningPanel {
  public readonly target = input.required<string>();
  public readonly vehicle = input.required<ReadonlyData<VehicleData>>();
  public readonly requestStatus = output<string>();

  public readonly cargo = computed((): TransferBuffers => ({
    input: this.vehicle().cargo,
    output: { slots: noSlots },
    recipe: null,
  }));
  /** Any item fits in the hold. */
  public readonly acceptedItems = computed(() => Object.keys(this.catalogue().content.items));
  public readonly used = computed(() => this.vehicle().cargo.slots.filter(Boolean).length);

  public toggleSeat(): void {
    this.send(
      this.vehicle().driven
        ? { type: 'vehicle-exit' }
        : { type: 'vehicle-enter', target: this.target() },
    );
  }

  public recover(): void {
    this.send({ type: 'vehicle-recover', target: this.target() });
  }

  private send(command: WorldCommand): void {
    const submitted = this.runtime.command(command);
    this.requestStatus.emit(
      submitted.status === 'queued' ? '' : 'Vehicle controls are unavailable while paused.',
    );
  }
}
