import { Component, computed, input, linkedSignal } from '@angular/core';
import { isByteList } from '../inspected-save';

const PAGE = 100;

/** One value of saved data. Records and lists open to show what they hold. */
@Component({
  selector: 'app-data-tree',
  imports: [],
  templateUrl: './data-tree.component.html',
  styleUrl: './data-tree.component.scss',
})
export class DataTreeComponent {
  public readonly label = input.required<string>();
  public readonly value = input.required<unknown>();
  public readonly startOpen = input(false);
  protected readonly open = linkedSignal(() => this.startOpen());
  /** Long lists open a page at a time. */
  protected readonly limit = linkedSignal({ source: this.value, computation: () => PAGE });
  private readonly keys = computed(() => {
    const value = this.value();
    return value && typeof value === 'object' && !isByteList(value) ? Object.keys(value) : null;
  });
  protected readonly branch = computed(() => !!this.keys()?.length);
  protected readonly children = computed(() => {
    if (!this.open()) return [];
    const value = this.value() as Record<string, unknown>;
    return (this.keys() ?? []).slice(0, this.limit()).map((key) => ({ key, value: value[key] }));
  });
  protected readonly remaining = computed(() =>
    Math.max(0, (this.keys()?.length ?? 0) - this.limit()),
  );

  /** A leaf's value, or what a closed branch holds. */
  protected readonly summary = computed(() => {
    const value = this.value();
    const keys = this.keys();
    if (value === undefined) return 'missing';
    if (isByteList(value)) return `${value.length.toLocaleString('en')} bytes`;
    if (!keys) return JSON.stringify(value);
    if (Array.isArray(value))
      return keys.length ? `${keys.length.toLocaleString('en')} items` : '[]';
    if (!keys.length) return '{}';
    // An ID or a type says more about a record than its size does.
    const { id, item, quantity } = value as Record<string, unknown>;
    if (typeof id === 'string') return id;
    if (typeof item === 'string') return `${String(quantity)} × ${item}`;
    return `${keys.length} ${keys.length === 1 ? 'field' : 'fields'}`;
  });

  protected toggled(event: Event): void {
    if (event.target instanceof HTMLDetailsElement) this.open.set(event.target.open);
  }

  protected more(): void {
    this.limit.update((limit) => limit + PAGE);
  }
}
