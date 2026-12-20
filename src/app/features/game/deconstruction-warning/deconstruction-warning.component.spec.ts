import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import axe from 'axe-core';
import { GameRuntimeService } from '../game-runtime.service';
import type { DeconstructionWarning } from '../deconstruction-ui-controller';
import { DeconstructionWarningComponent } from './deconstruction-warning.component';

describe('Deconstruction warning', () => {
  it('names the working machine, focuses Keep, and resolves by button or Escape', async () => {
    const runtime = {
      deconstructionWarning: signal<DeconstructionWarning | null>({
        target: 'building-1',
        buildingId: 'recycler',
      }),
      resolveDeconstruction: vi.fn(),
    };
    TestBed.configureTestingModule({
      imports: [DeconstructionWarningComponent],
      providers: [{ provide: GameRuntimeService, useValue: runtime }],
    });
    const fixture = TestBed.createComponent(DeconstructionWarningComponent);
    document.body.append(fixture.nativeElement);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    try {
      const dialog = root.querySelector('[role="alertdialog"]')!;
      expect(dialog.textContent).toContain('Remove the working Mixed-output recycler?');
      const [keep, remove] = Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
      expect(document.activeElement).toBe(keep);
      expect(remove.textContent).toContain('Remove Mixed-output recycler');

      root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(runtime.resolveDeconstruction).toHaveBeenLastCalledWith(false);
      remove.click();
      expect(runtime.resolveDeconstruction).toHaveBeenLastCalledWith(true);
      keep.click();
      expect(runtime.resolveDeconstruction).toHaveBeenLastCalledWith(false);
      expect((await axe.run(root)).violations).toEqual([]);
    } finally {
      fixture.destroy();
      root.remove();
    }
  });
});
