import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import { createPreviewFixture } from '../../../ui-preview/ui-preview.fixtures';
import { guideStep } from '../opening-guide';
import type { OpeningDestination } from '../opening-plan';
import { ManualPanelComponent } from './manual-panel.component';

describe('Field manual', () => {
  async function render() {
    const world = createPreviewFixture('workshop').world;
    const fixture = TestBed.createComponent(ManualPanelComponent);
    fixture.componentRef.setInput('world', world);
    fixture.componentRef.setInput(
      'objective',
      guideStep(world, () => 1),
    );
    fixture.componentRef.setInput('actionLabel', 'Research');
    const destinations: OpeningDestination[] = [];
    fixture.componentInstance.navigate.subscribe((target) => destinations.push(target));
    await fixture.whenStable();
    return { fixture, root: fixture.nativeElement as HTMLElement, destinations };
  }

  it('opens on the current objective with clickable steps and material meters', async () => {
    const { root, destinations } = await render();
    const selected = root.querySelector('[role="tab"][aria-selected="true"]')!;
    expect(selected.id).toBe('manual-topic-objective');
    const objective = root.querySelector<HTMLElement>('[data-manual-objective]')!;
    expect(objective.hidden).toBe(false);
    expect(objective.textContent).toContain(
      guideStep(createPreviewFixture('workshop').world, () => 1).title,
    );
    // The objective appears once: every reference entry stays hidden until chosen.
    expect([...root.querySelectorAll<HTMLElement>('.topic-entry')].every((e) => e.hidden)).toBe(
      true,
    );
    const steps = [...root.querySelectorAll<HTMLButtonElement>('[data-plan-step]')];
    expect(steps.length).toBeGreaterThan(0);
    steps[0].click();
    expect(destinations[0]?.kind).toMatch(/research|craft/);
    const material = root.querySelector('[data-plan-material]')!;
    expect(material.querySelector('progress')).not.toBeNull();
    expect(material.querySelector('.sw-meter-value')?.textContent).toMatch(/\d+ \/ \d+/);
    expect((await axe.run(root)).violations).toEqual([]);
  });

  it('moves between topics with the arrow keys and shows one entry at a time', async () => {
    const { fixture, root } = await render();
    const first = root.querySelector<HTMLButtonElement>('#manual-topic-objective')!;
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('manual-topic-basics');
    expect(root.querySelector<HTMLElement>('#manual-entry-basics')!.hidden).toBe(false);
    expect(root.querySelector<HTMLElement>('[data-manual-objective]')!.hidden).toBe(true);
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
    );
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('manual-topic-saves');
    expect(root.querySelector('#manual-entry-saves li')?.textContent).toContain('Menu pauses');
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    await fixture.whenStable();
    expect(document.activeElement?.id).toBe('manual-topic-objective');
    expect((await axe.run(root)).violations).toEqual([]);
  });
});
