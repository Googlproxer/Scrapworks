import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { defaultProfile, type BindingProfile, type ControllerType } from '@contracts/input';
import { GameRuntimeService } from '../game/game-runtime.service';
import { injectControlPrompts, type ControlPrompts } from './control-prompts';

describe('injectControlPrompts', () => {
  const activeController = signal<ControllerType | null>(null);
  const profile = signal<BindingProfile>(defaultProfile);
  let prompts: ControlPrompts;

  beforeEach(() => {
    activeController.set(null);
    profile.set(defaultProfile);
    TestBed.configureTestingModule({
      providers: [
        { provide: GameRuntimeService, useValue: { activeController, settings: { profile } } },
      ],
    });
    prompts = TestBed.runInInjectionContext(injectControlPrompts);
  });

  it('names only the controls of the device in use, in its own words', () => {
    expect(prompts.gameplay('build')).toBe('B');
    expect(prompts.gameplay('move')).toBe('W / S / A / D');
    activeController.set('dualsense');
    expect(prompts.gameplay('build')).toBe('Circle');
    expect(prompts.gameplay('toggleCamera')).toBe('R3');
    expect(prompts.gameplay('move')).toBe('Left stick');
    expect(prompts.ui('nextTab')).toBe('R1');
    activeController.set('xbox');
    expect(prompts.gameplay('act')).toBe('A');
    expect(prompts.ui('nextTab')).toBe('RB');
  });

  it('names the contextual button for what it covers until the player binds one of their own', () => {
    activeController.set('dualsense');
    for (const action of ['salvage', 'confirm', 'interact'] as const)
      expect(prompts.gameplay(action)).toBe('Cross');
    const custom = structuredClone(defaultProfile) as unknown as {
      contexts: { gameplay: Record<string, unknown[]> };
    };
    custom.contexts.gameplay['salvage'].push({ device: 'gamepad', button: 'west' });
    profile.set(custom as unknown as BindingProfile);
    expect(prompts.gameplay('salvage')).toBe('Square');
    expect(prompts.gameplay('interact')).toBe('Cross');
  });

  it('falls back to the action name when the device has nothing bound', () => {
    const custom = structuredClone(defaultProfile) as unknown as {
      contexts: { gameplay: Record<string, unknown[]> };
    };
    custom.contexts.gameplay['build'] = [];
    profile.set(custom as unknown as BindingProfile);
    expect(prompts.gameplay('build')).not.toBe('');
  });
});
