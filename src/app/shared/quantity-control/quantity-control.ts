import { Component, computed, input, linkedSignal, model, output } from '@angular/core';
import { HelpHint } from '../help-hint/help-hint';

@Component({
  selector: 'app-quantity-control',
  imports: [HelpHint],
  templateUrl: './quantity-control.html',
  styleUrl: './quantity-control.scss',
})
export class QuantityControl {
  public readonly fieldId = input.required<string>();
  public readonly label = input.required<string>();
  public readonly limit = input.required<number>();
  public readonly maximum = input.required<number>();
  public readonly maxLabel = input.required<string>();
  public readonly disabled = input(false);
  public readonly value = model.required<number>();
  public readonly validChange = output<boolean>();
  public readonly draft = linkedSignal(() => String(this.value()));
  public readonly inactive = computed(() => this.disabled() || this.limit() < 1);

  public edit(field: HTMLInputElement): void {
    this.draft.set(field.value);
    const value = field.valueAsNumber;
    const valid = Number.isSafeInteger(value) && value >= 1 && value <= this.limit();
    this.validChange.emit(valid);
    if (valid) this.value.set(value);
  }

  public commit(field: HTMLInputElement, event?: Event): void {
    event?.preventDefault();
    event?.stopPropagation();
    const parsed = field.valueAsNumber;
    this.set(Number.isInteger(parsed) ? parsed : this.value());
    field.value = this.draft();
  }

  public adjust(direction: -1 | 1, event: MouseEvent): void {
    const control = event.ctrlKey || event.metaKey;
    const multiplier = control ? (event.shiftKey ? 50 : 10) : event.shiftKey ? 5 : 1;
    this.set(this.value() + direction * multiplier);
  }

  public useMax(): void {
    if (this.maximum() > 0) this.set(this.maximum());
  }

  private set(value: number): void {
    const clamped = Math.max(1, Math.min(this.limit(), value));
    this.value.set(clamped);
    this.draft.set(String(clamped));
    this.validChange.emit(true);
  }
}
