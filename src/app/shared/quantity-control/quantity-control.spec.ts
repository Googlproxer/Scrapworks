import { TestBed } from '@angular/core/testing';
import { QuantityControl } from './quantity-control';

describe('Quantity control', () => {
  it('applies symmetric modifiers, commits numeric edits and respects context bounds', async () => {
    const fixture = TestBed.createComponent(QuantityControl);
    const component = fixture.componentRef;
    component.setInput('fieldId', 'quantity-test');
    component.setInput('label', 'Test quantity');
    component.setInput('limit', 90);
    component.setInput('maximum', 67);
    component.setInput('maxLabel', 'Maximum affordable quantity');
    component.setInput('value', 2);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector('input')!;
    const increase = root.querySelector<HTMLButtonElement>(
      '[aria-label="Increase test quantity"]',
    )!;
    const decrease = root.querySelector<HTMLButtonElement>(
      '[aria-label="Decrease test quantity"]',
    )!;
    for (const [options, expected] of [
      [{}, 3],
      [{ shiftKey: true }, 8],
      [{ ctrlKey: true }, 18],
      [{ shiftKey: true, metaKey: true }, 68],
    ] as const) {
      increase.dispatchEvent(new MouseEvent('click', options));
      await fixture.whenStable();
      expect(input.valueAsNumber).toBe(expected);
    }
    decrease.dispatchEvent(new MouseEvent('click', { shiftKey: true, ctrlKey: true }));
    await fixture.whenStable();
    expect(input.valueAsNumber).toBe(18);
    root.querySelector<HTMLButtonElement>('[aria-label^="Max: Maximum affordable"]')!.click();
    await fixture.whenStable();
    expect(input.valueAsNumber).toBe(67);
    for (const [entry, expected] of [
      ['999', 90],
      ['1.5', 90],
      ['', 90],
      ['0', 1],
    ] as const) {
      input.value = entry;
      input.dispatchEvent(new Event('input'));
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      input.dispatchEvent(enter);
      await fixture.whenStable();
      expect(enter.defaultPrevented).toBe(true);
      expect(input.valueAsNumber).toBe(expected);
    }
  });
});
