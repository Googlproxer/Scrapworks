import { Subject } from 'rxjs';
import type { FactoryCommand } from '@contracts/factory';
import type { CommandResult } from '@contracts/world';
import type { SessionEvent } from '@contracts/session-event';
import type { WorldView } from '@contracts/world';
import { DeconstructionUiController } from './deconstruction-ui-controller';

describe('Deconstruction UI controller', () => {
  function setup() {
    const events = new Subject<SessionEvent>();
    const commands: FactoryCommand[] = [];
    const ports = {
      world: () =>
        ({ buildings: [{ id: 'building-1', buildingId: 'recycler' }] }) as unknown as WorldView,
      events$: events,
      submit: vi.fn((command: FactoryCommand) => {
        commands.push(command);
        return { status: 'queued' as const, sequence: commands.length, generation: 1 };
      }),
      message: vi.fn(),
      setUiFocused: vi.fn(),
      focusViewport: vi.fn(),
    };
    const controller = new DeconstructionUiController(ports);

    const acknowledge = (sequence: number, result: CommandResult) =>
      events.next({
        id: sequence,
        tick: 1,
        generation: 1,
        event: { kind: 'command-result', acknowledgement: { sequence, tick: 1, result } },
      });

    return { controller, ports, commands, acknowledge };
  }

  it('removes idle buildings at once and warns before removing a working machine', () => {
    const { controller, ports, commands, acknowledge } = setup();
    controller.remove('building-1');
    controller.remove('building-1'); // One removal in flight at a time.
    expect(commands).toEqual([{ type: 'factory-dismantle', target: 'building-1' }]);
    acknowledge(1, { accepted: false, reason: 'busy' });
    expect(controller.warning()).toEqual({ target: 'building-1', buildingId: 'recycler' });
    expect(ports.setUiFocused).toHaveBeenCalledWith(true);

    controller.remove('building-1'); // The open warning blocks further clicks.
    expect(commands).toHaveLength(1);
    controller.resolve(false);
    expect(controller.warning()).toBeNull();
    expect(ports.focusViewport).toHaveBeenCalledTimes(1);
    expect(commands).toHaveLength(1);

    controller.remove('building-1');
    acknowledge(2, { accepted: false, reason: 'busy' });
    controller.resolve(true);
    expect(commands[2]).toEqual({
      type: 'factory-dismantle',
      target: 'building-1',
      confirmed: true,
    });
    acknowledge(3, { accepted: true, reason: null });
    expect(controller.warning()).toBeNull();
    controller.dispose();
  });

  it('explains bag and reach refusals without a warning', () => {
    const { controller, ports, acknowledge } = setup();
    controller.remove('building-1');
    acknowledge(1, { accepted: false, reason: 'capacity' });
    expect(ports.message).toHaveBeenLastCalledWith(
      'Make room in your bag for the building and everything it holds.',
    );
    controller.remove('building-1');
    acknowledge(2, { accepted: false, reason: 'out-of-reach' });
    expect(ports.message).toHaveBeenLastCalledWith(
      'Move within two metres to deconstruct this building.',
    );
    controller.remove('building-1');
    acknowledge(3, { accepted: false, reason: 'busy' });
    controller.resolve(true);
    acknowledge(4, { accepted: false, reason: 'busy' });
    expect(ports.message).toHaveBeenLastCalledWith('This building cannot be removed right now.');
    expect(controller.warning()).toBeNull();
    controller.dispose();
  });
});
