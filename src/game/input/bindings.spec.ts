import { defaultProfile, validateBindingProfile } from '@contracts/input';

describe('binding profiles', () => {
  it('adds opening actions to an older profile while preserving player bindings and explicit unbinding', () => {
    const old = structuredClone(defaultProfile) as unknown as {
      schemaVersion: number;
      contexts: Record<string, Record<string, unknown>>;
    };
    old.contexts['gameplay']['move'] = [];
    delete old.contexts['gameplay']['salvage'];
    delete old.contexts['gameplay']['toggleSalvage'];
    for (const name of [
      'slot1',
      'slot2',
      'slot3',
      'slot4',
      'slot5',
      'slot6',
      'slot7',
      'slot8',
      'previousSlot',
      'nextSlot',
    ])
      delete old.contexts['gameplay'][name];
    delete old.contexts['ui']['wind'];
    const upgraded = validateBindingProfile(old);
    expect(upgraded.contexts.gameplay.move).toEqual([]);
    expect(upgraded.contexts.gameplay.salvage).toEqual(defaultProfile.contexts.gameplay.salvage);
    expect(upgraded.contexts.ui.wind).toEqual(defaultProfile.contexts.ui.wind);
    expect(upgraded.contexts.gameplay.slot1).toEqual(defaultProfile.contexts.gameplay.slot1);
    expect(upgraded.contexts.gameplay.nextSlot).toEqual(defaultProfile.contexts.gameplay.nextSlot);
    expect(old.contexts['ui']['wind']).toBeUndefined();
  });
  it('copies caller-owned configuration and preserves intentionally unbound actions', () => {
    const profile = validateBindingProfile(defaultProfile);
    const edited = {
      ...profile,
      contexts: { ...profile.contexts, gameplay: { ...profile.contexts.gameplay, move: [] } },
    };
    const validated = validateBindingProfile(edited);
    expect(validated.contexts.gameplay.move).toEqual([]);
    expect(validated).not.toBe(edited);
    expect(validated.contexts.ui.navigate).not.toBe(edited.contexts.ui.navigate);
  });
  it.each([null, {}, { schemaVersion: 2 }, { ...defaultProfile, contexts: {} }])(
    'rejects malformed profile %s',
    (value) => {
      expect(() => validateBindingProfile(value)).toThrow();
    },
  );
  it.each([NaN, Infinity, -0.1, 1])('rejects invalid stick deadzone %s', (deadzone) => {
    expect(() =>
      validateBindingProfile({
        ...defaultProfile,
        contexts: {
          ...defaultProfile.contexts,
          gameplay: {
            ...defaultProfile.contexts.gameplay,
            move: [{ kind: 'stick2d', stick: 'left', deadzone }],
          },
        },
      }),
    ).toThrow();
  });
  it('rejects unknown keyboard codes and controller buttons', () => {
    for (const binding of [
      { device: 'keyboard', code: '__proto__' },
      { device: 'gamepad', button: 'unknown' },
    ]) {
      expect(() =>
        validateBindingProfile({
          ...defaultProfile,
          contexts: {
            ...defaultProfile.contexts,
            gameplay: { ...defaultProfile.contexts.gameplay, jump: [binding] },
          },
        }),
      ).toThrow();
    }
  });

  describe('contextual controller button', () => {
    const pad = (button: string) => ({ device: 'gamepad', button });

    /** A profile saved before one button covered placing, inspecting and salvaging. */
    function earlier(gameplay: Record<string, unknown> = {}): Record<string, unknown> {
      const profile = structuredClone(defaultProfile) as unknown as {
        contexts: Record<string, Record<string, unknown>>;
      };
      for (const name of ['act', 'aim', 'toggleCamera', 'rotatePlacementBack'])
        delete profile.contexts['gameplay'][name];
      for (const name of Object.keys(profile.contexts['ui']))
        if (!['navigate', 'submit', 'cancel'].includes(name)) delete profile.contexts['ui'][name];
      Object.assign(profile.contexts['gameplay'], {
        salvage: [{ device: 'keyboard', code: 'KeyF' }, pad('rightStick')],
        confirm: [{ device: 'mouse', button: 'primary' }, pad('south')],
        interact: [
          { device: 'keyboard', code: 'KeyE' },
          { device: 'mouse', button: 'primary' },
          pad('west'),
        ],
        cancel: [{ device: 'keyboard', code: 'Escape' }, pad('east')],
        build: [{ device: 'keyboard', code: 'KeyB' }, pad('select')],
        ...gameplay,
      });
      return profile as unknown as Record<string, unknown>;
    }

    it('moves the old default buttons to the current scheme in a saved profile', () => {
      expect(validateBindingProfile(earlier())).toEqual(defaultProfile);
    });

    it('gives each gameplay button one job, apart from pairs that never meet', () => {
      const uses = new Map<string, string[]>();
      for (const [action, choices] of Object.entries(defaultProfile.contexts.gameplay))
        for (const choice of choices)
          if ('device' in choice && choice.device === 'gamepad')
            uses.set(choice.button, [...(uses.get(choice.button) ?? []), action]);
      expect([...uses.values()].filter((names) => names.length > 1)).toEqual([
        ['act', 'jump'],
        ['toggleSalvage', 'rotatePlacementBack'],
        ['rotatePlacement', 'recoverVehicle'],
      ]);
    });

    it("keeps the player's own buttons, and leaves current profiles alone", () => {
      const chosen = [{ device: 'keyboard', code: 'KeyF' }, pad('dpadUp')];
      expect(
        validateBindingProfile(earlier({ salvage: chosen })).contexts.gameplay.salvage,
      ).toEqual(chosen);
      const current = structuredClone(defaultProfile) as unknown as {
        contexts: { gameplay: Record<string, unknown> };
      };
      current.contexts.gameplay['confirm'] = [pad('south')];
      expect(validateBindingProfile(current).contexts.gameplay.confirm).toEqual([pad('south')]);
    });
  });
});
