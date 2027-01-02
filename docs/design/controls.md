# Controls

Default controls, how a controller is meant to feel, and what to do when an action is added. `defaultProfile` in [`src/contracts/input.ts`](../../src/contracts/input.ts) owns the bindings, and players can change all of them in Controls.

## Controller

Simon asked for this scheme on 26 December 2026 after playing with a DualSense: rely on context instead of a button for every interaction, and follow what other factory games do. Factorio puts a free cursor on the right stick and its toggle on the stick press; the shoulder buttons change tabs in most console menus.

| Control (DualSense / Xbox) | In the world                                                         | In a menu                                   |
| -------------------------- | -------------------------------------------------------------------- | ------------------------------------------- |
| Left stick                 | Move or steer; press to sprint                                       | Move the focus                              |
| Right stick                | Move the cursor                                                      | Scroll, or wind the MiniFab while it shows  |
| R3                         | Give the right stick to the camera, and back                         |                                             |
| Cross / A                  | Whatever fits: see below                                             | Choose                                      |
| Circle / B                 | Build mode on and off                                                | Back                                        |
| Square / X                 | Get in or out of a buggy                                             |                                             |
| Triangle / Y               | Open the field kit                                                   | Close the field kit                         |
| L1 / LB                    | Toggle salvage; while building, turn back                            | Previous tab                                |
| R1 / RB                    | Turn a building; set a buggy upright                                 | Next tab                                    |
| L2 / LT                    | Zoom out                                                             | Hold for ×5, quick assign or carrying along |
| R2 / RT                    | Zoom in                                                              | Hold for ×10                                |
| D-pad                      | Left and right pick a slot, down deconstructs, up shows the controls | Move the focus                              |
| Options / Menu             | Pause menu                                                           | Back                                        |

Pressing Circle / B in deconstruct mode swaps to build mode, as the B key does. Create / View has no default, so it is free for a later action.

### The contextual button

`act` does the obvious thing, and the prompt beside the cursor names it first. The order is:

1. Build mode places or connects; deconstruct mode removes.
2. A driver opens the buggy's cargo.
3. What the cursor points at: open cargo, inspect a building, pick up a pile or hold to salvage a deposit.
4. With nothing under the cursor, the closest deposit within two metres and then the closest pile, so gathering needs no aiming. Reach is measured to the nearest part of the deposit's solid middle, the smaller ring in the collision debug drawing.

`worldAction` in [`context-action-controller.ts`](../../src/game/views/context-action-controller.ts) holds steps 2 to 4. A prompt never offers a press that would be refused: an out-of-reach deposit says to move closer.

### The cursor

The cursor is a point in the viewport, so it stays put on screen while the player walks and the build grid is picked under it as it is under a mouse. Tilt is squared, for picking a single cell. A driver has no cursor and the stick always turns the camera.

### Focus

The Field Kit fills the screen, so it has the focus to itself: `app-field-kit` carries `data-exclusive-focus` while it is open, the controller and arrow keys stay inside it, and the developer controls are hidden. Give any other full screen that is part of the page the same attribute. Smaller panels can share the focus with the controls around them.

[`UiInputAdapterService`](../../src/app/features/ui/ui-input-adapter.service.ts) keeps one control held whenever a menu is open. If the control is disabled for a moment it stays held; if it goes away the closest one takes over; each tab remembers where it was left. Mark the control a screen should start on with `data-controller-start`. The [focus frame](../art/ui-kit.md#controller-pieces) is drawn above every dialog, because browsers hide their own outline after a mouse click and scroll regions cut it off.

A surface that opens over its screen, such as the research details, is marked `data-controller-layer`. The controller stays inside it, and Circle / B (or Escape) presses the control in it marked `data-controller-back` before it closes the whole screen. When it opens, move the focus to its main action; when it closes, move it back to what opened it. Choosing a technology therefore lands on Queue, so Cross / A twice queues it and Circle / B returns to the tree.

Crafting works the same way without a surface over the list: choosing a recipe moves to its Craft or Request button when that can be pressed, and Circle / B goes back to the recipe. The area beside a list names the entry to go back to with `data-controller-return`, a selector.

Opening a machine starts on Collect all, or on the bag while there is nothing to collect. A start can arrive with the machine's details, after its dialog opens, and is taken until the player steers.

The right stick winds the MiniFab from anywhere on the screen that shows its handle, so it does not scroll there.

## Prompts follow the device

The game shows only the controls of the device in use and switches as soon as another one is used. A mouse has to move more than a few pixels, so a bumped desk does not take the controller away. `<html data-controller>` is present while a controller is in use.

Name controls in the UI through [`injectControlPrompts()`](../../src/app/features/controls/control-prompts.ts), never as literal keys, and prefer wording that suits every device ("Choose a machine" rather than "Click a machine").

Show them with `<app-input-prompt [inputs]="prompts.gameplayInputs('build')" />`: it draws the button's icon for the controller in use, writes keys as words, and gives assistive technology the name either way. Use the plain strings, `gameplay()` and `ui()`, only where markup cannot go, such as tooltips, labels and sentences built in code. The icons and their licence are described in [input icons](../../art/ui/input-icons/v1/README.md).

## Adding an action

- First ask whether `act` can cover it in context. Give it its own button only when it must work at any time.
- Add it to `actions`, `defaultProfile` and the list of new names in `validateBindingProfile`, so saved profiles gain it without losing the player's own bindings.
- Add its label in `binding-label-messages.ts` and its row in the controls overlay, for each device that has it.

## Trying it without a controller

Chromium reads whatever `navigator.getGamepads()` returns. In a Playwright init script, return an object with `mapping: 'standard'`, a DualSense or Xbox `id`, four `axes` and 18 `buttons`, dispatch `gamepadconnected`, and change its values between frames. A physical controller still has the last word on feel.
