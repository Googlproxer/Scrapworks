import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  defaultProfile,
  type ButtonControl,
  type ControllerType,
  type PadButton,
  type Vector2Binding,
} from '@contracts/input';
import axe from 'axe-core';
import { BindingLabels, type InputName } from '../binding-labels.service';
import { InputPromptComponent } from './input-prompt.component';

@Component({
  imports: [InputPromptComponent],
  template: `<p>Press <app-input-prompt [inputs]="inputs()" /> to build</p>`,
})
class Host {
  public readonly inputs = signal<readonly InputName[]>([]);
}

describe('InputPromptComponent', () => {
  const show = async (binding: ButtonControl | Vector2Binding, type: ControllerType) => {
    const fixture = TestBed.createComponent(Host);
    fixture.componentInstance.inputs.set(TestBed.inject(BindingLabels).inputs(binding, type));
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    return {
      root,
      icons: [...root.querySelectorAll<HTMLElement>('[data-input-icon]')].map(
        (icon) => icon.dataset['inputIcon'],
      ),
      text: root.textContent.replace(/\s+/g, ' ').trim(),
      visible: root.innerText.replace(/\s+/g, ' ').trim(),
    };
  };

  const pad = (button: PadButton): ButtonControl => ({ device: 'gamepad', button });

  it('shows each controller its own icon and keeps the name for assistive technology', async () => {
    for (const [type, icon, name] of [
      ['dualsense', 'playstation.south', 'Cross'],
      ['dualshock', 'playstation.south', 'Cross'],
      ['xbox', 'xbox.south', 'A'],
    ] as const) {
      const { icons, text, root } = await show(pad('south'), type);
      expect(icons).toEqual([icon]);
      expect(text).toBe(`Press ${name} to build`);
      expect(root.querySelector('path')?.getAttribute('d')).toMatch(/^M/);
      expect((await axe.run(root)).violations).toEqual([]);
    }
  });

  it('has an icon for every button and stick, except the DualShock buttons known by a word', () => {
    const labels = TestBed.inject(BindingLabels);
    const buttons = ['south', 'east', 'west', 'north', 'leftShoulder', 'rightShoulder'] as const;
    const others = ['leftTrigger', 'rightTrigger', 'leftStick', 'rightStick'] as const;
    const dpad = ['dpadUp', 'dpadDown', 'dpadLeft', 'dpadRight'] as const;
    for (const type of ['xbox', 'dualshock', 'dualsense'] as const) {
      const seen = [...buttons, ...others, ...dpad].map(
        (button) => labels.inputs(pad(button), type)[0].icon,
      );
      expect(seen, type).not.toContain(null);
      expect(new Set(seen).size, type).toBe(seen.length);
      for (const button of ['start', 'select'] as const)
        expect(labels.inputs(pad(button), type)[0].icon === null, type).toBe(type === 'dualshock');
    }
    expect(labels.inputs(defaultProfile.contexts.gameplay.move[1], 'xbox')).toEqual([
      { name: 'Left stick', icon: 'stick.left' },
    ]);
  });

  it('writes keys, and buttons without an icon, as words', async () => {
    const key = await show({ device: 'keyboard', code: 'KeyB' }, 'xbox');
    expect(key.icons).toEqual([]);
    expect(key.visible).toBe('Press B to build');
    expect((await show(pad('select'), 'dualshock')).visible).toBe('Press Share to build');
  });

  it('splits a D-pad binding into its four directions', async () => {
    const { icons, text } = await show(
      {
        kind: 'buttons2d',
        up: pad('dpadUp'),
        down: pad('dpadDown'),
        left: pad('dpadLeft'),
        right: pad('dpadRight'),
      },
      'dualsense',
    );
    expect(icons).toEqual(['dpadUp', 'dpadDown', 'dpadLeft', 'dpadRight']);
    expect(text).toBe('Press D-pad up / D-pad down / D-pad left / D-pad right to build');
  });

  it('does not make its line of text taller', async () => {
    const { root } = await show(pad('leftTrigger'), 'xbox');
    const line = root.querySelector('p')!;
    line.style.lineHeight = '1.5';
    const height = line.getBoundingClientRect().height;
    line.querySelector('app-input-prompt')!.remove();
    expect(height).toBeCloseTo(line.getBoundingClientRect().height, 0);
  });
});
