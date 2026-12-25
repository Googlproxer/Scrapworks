import {
  afterNextRender,
  Component,
  computed,
  inject,
  Injector,
  input,
  output,
} from '@angular/core';
import { roundRate } from '@content/machine-rates';

/** One number of the balance, with what the game has now when the two differ. */
@Component({
  selector: 'app-number-field',
  templateUrl: './number-field.component.html',
  styleUrl: './number-field.component.scss',
})
export class NumberFieldComponent {
  private readonly injector = inject(Injector);
  public readonly label = input.required<string>();
  public readonly value = input.required<number>();
  /** The number in the game now. Null when there is nothing to compare with. */
  public readonly game = input<number | null>(null);
  public readonly whole = input(false);
  public readonly least = input(0);
  /** Hide the label where a table heading already says it. It stays for screen readers. */
  public readonly quiet = input(false);
  public readonly changed = output<number>();
  protected readonly shown = computed(() => roundRate(this.value()));
  protected readonly was = computed(() => {
    const game = this.game();
    return game === null || roundRate(game) === this.shown() ? null : roundRate(game);
  });

  protected commit(field: HTMLInputElement): void {
    const value = field.valueAsNumber;
    const allowed =
      Number.isFinite(value) &&
      (value > 0 || (value === 0 && this.whole() && this.least() === 0)) &&
      value >= this.least();
    const next = this.whole() ? Math.round(value) : value;
    if (allowed && next !== this.shown()) this.changed.emit(next);
    // A refused or rounded number gives way to the one in use, once that is known.
    afterNextRender(
      { write: () => (field.value = String(this.shown())) },
      { injector: this.injector },
    );
  }
}
