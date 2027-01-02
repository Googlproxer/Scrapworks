import type { OpeningCommand } from '@contracts/opening';
import type { CommandSubmission } from '@contracts/session-event';
import type { WorldView } from '@contracts/world';
import { OpeningUiController } from './opening-ui-controller';

describe('Opening UI controller', () => {
  const deposit = (id: string, x: number, quantity = 10) => ({
    id,
    quantity,
    position: { x, y: 0, z: 0 },
  });

  function salvaged(selected: string | null, deposits: ReturnType<typeof deposit>[]) {
    const submit = vi.fn<(command: OpeningCommand) => CommandSubmission>(() => ({
      status: 'unavailable',
    }));
    new OpeningUiController({
      world: () =>
        ({ player: { position: { x: 0, y: 0, z: 0 } }, deposits }) as unknown as WorldView,
      selectedEntityId: () => selected,
      depositDistance: ({ position }) => position.x,
      submit,
      setUiFocused: vi.fn(),
      focusViewport: vi.fn(),
    }).salvageNearby();
    return submit.mock.calls.map(([command]) => command);
  }

  it('salvages the selected deposit while it is in reach, and otherwise the nearest', () => {
    const near = deposit('near', 1);
    const chosen = deposit('chosen', 1.5);

    const target = (id: string) => [{ type: 'salvage', target: id }];

    expect(salvaged('chosen', [near, chosen])).toEqual(target('chosen'));
    expect(salvaged(null, [near, chosen])).toEqual(target('near'));
    // Clicked earlier, before walking away or using it up.
    expect(salvaged('chosen', [near, deposit('chosen', 40)])).toEqual(target('near'));
    expect(salvaged('chosen', [near, deposit('chosen', 1.5, 0)])).toEqual(target('near'));
  });
});
