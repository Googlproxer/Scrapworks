import { DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { LEGACY_OPENING } from '@content/opening';
import type { SessionEvent } from '@contracts/session-event';
import { Subject } from 'rxjs';
import { GameRuntimeService } from '../game-runtime.service';
import { DevToolsComponent } from './dev-tools.component';

describe('DevToolsComponent', () => {
  it('submits only on Apply and reports the matching worker result without moving focus', async () => {
    const events$ = new Subject<SessionEvent>();
    const command = vi.fn().mockReturnValue({ status: 'queued', sequence: 2, generation: 3 });
    const close = vi.fn();
    const world = signal({ opening: { contentVersion: LEGACY_OPENING.content.version } });
    await TestBed.configureTestingModule({
      imports: [DevToolsComponent],
      providers: [
        { provide: DialogRef, useValue: { close } },
        { provide: GameRuntimeService, useValue: { events$, command, world } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(DevToolsComponent);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const select = root.querySelector('select')!;
    const [closeButton, applyButton] = root.querySelectorAll('button');
    const status = root.querySelector('[role="status"]')!;
    expect(select.value).toBe('first-factory');
    expect(root.querySelector('#checkpoint-description')?.textContent).not.toContain('conveyors');
    select.value = 'sorting-labs';
    select.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    expect(root.querySelector('#checkpoint-description')?.textContent).toContain('conveyors');
    expect(command).not.toHaveBeenCalled();

    applyButton.focus();
    applyButton.click();
    applyButton.click();
    await fixture.whenStable();
    expect(command).toHaveBeenCalledExactlyOnceWith({
      type: 'apply-testing-checkpoint',
      checkpoint: 'sorting-labs',
    });
    expect(applyButton.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(applyButton);

    function result(
      generation: number,
      sequence: number,
      outcome: { accepted: boolean; reason: 'capacity' | null } | 'cancelled',
    ) {
      events$.next({
        generation,
        id: 1,
        tick: 1,
        event: {
          kind: 'command-result',
          acknowledgement: { sequence, tick: 1, result: outcome },
        },
      });
    }

    result(1, 2, 'cancelled');
    result(3, 1, 'cancelled');
    await fixture.whenStable();
    expect(status.textContent).toContain('Applying checkpoint');
    result(3, 2, 'cancelled');
    await fixture.whenStable();
    expect(status.textContent).toContain('Checkpoint cancelled');

    applyButton.click();
    result(3, 2, { accepted: false, reason: 'capacity' });
    await fixture.whenStable();
    expect(status.textContent).toContain('could not fit');
    applyButton.click();
    result(3, 2, { accepted: true, reason: null });
    await fixture.whenStable();
    expect(status.textContent).toContain('Sorting & Labs applied');
    expect(applyButton.getAttribute('aria-disabled')).toBeNull();
    closeButton.click();
    expect(close).toHaveBeenCalledOnce();
    events$.complete();
  });
});
