import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import axe from 'axe-core';
import type { ControllerAim } from '@contracts/game-client';
import type { ControllerType } from '@contracts/input';
import { GameRuntimeService } from '../game-runtime.service';
import { ControllerCursorComponent } from './controller-cursor.component';

describe('ControllerCursorComponent', () => {
  const controllerAim = signal<ControllerAim | null>(null);
  const activeController = signal<ControllerType | null>('dualsense');

  const aim = (value: Partial<ControllerAim> = {}): ControllerAim => ({
    x: 0.25,
    y: 0.5,
    stick: 'cursor',
    prompts: [],
    ...value,
  });

  function render() {
    TestBed.configureTestingModule({
      imports: [ControllerCursorComponent],
      providers: [{ provide: GameRuntimeService, useValue: { controllerAim, activeController } }],
    });
    const fixture = TestBed.createComponent(ControllerCursorComponent);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    const show = (value: ControllerAim | null) => {
      controllerAim.set(value);
      fixture.detectChanges();
      return element.textContent.replace(/\s+/g, ' ').trim();
    };

    return { element, show };
  }

  it('sits where the stick points and names the button for the action there', async () => {
    const { element, show } = render();
    expect(show(null)).toBe('');
    expect(show(aim({ prompts: [{ action: 'act', verb: 'salvage' }] }))).toBe(
      'Cross Hold to salvage',
    );
    const cursor = element.querySelector<HTMLElement>('.cursor')!;
    expect(cursor.style.insetInlineStart).toBe('25%');
    expect(cursor.style.insetBlockStart).toBe('50%');
    expect((await axe.run(element)).violations).toEqual([]);
  });

  it('offers no button for a deposit that is out of reach or still sealed', () => {
    const { show } = render();
    expect(show(aim({ prompts: [{ action: 'act', verb: 'approach' }] }))).toBe(
      'Move closer to salvage',
    );
    expect(show(aim({ prompts: [{ action: 'act', verb: 'sealed' }] }))).toBe(
      'Restore this land to open it',
    );
  });

  it('says how to get the cursor back and hides it behind the wheel', () => {
    const { element, show } = render();
    expect(show(aim({ stick: 'camera' }))).toBe('R3 Back to cursor');
    expect(element.querySelector('.reticle')).not.toBeNull();
    expect(show(aim({ stick: 'driving', prompts: [{ action: 'drive', verb: 'leave' }] }))).toBe(
      'Square Get out',
    );
    expect(element.querySelector('.reticle')).toBeNull();
  });
});
