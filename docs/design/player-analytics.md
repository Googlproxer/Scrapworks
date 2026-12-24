# Player analytics

Scrapworks can send gameplay events and error reports to PostHog (EU), so we can see where players get stuck, what is too easy, and what breaks. The [event and funnel plan](https://claude.ai/artifact/519NNYXxbxeByYabKc4wqq) holds the wider list; this page describes what is built.

## Rules

- **Nothing is sent or stored before the player agrees.** A banner in the corner of the main menu asks until it is answered. Privacy on the main menu and pause menu changes the answer. PostHog is a separate download, requested only after a yes.
- **Only our own events are sent.** Click tracking, page views, session recording, surveys and remote switches are all off in [`posthog-client.ts`](../../src/app/shared/analytics/posthog-client.ts).
- **Never send** names, save names, typed text or error text that contains them.
- **Send milestones, not actions.** A large factory has over 100,000 buildings and the free plan allows one million events a month, so nothing may be sent per building, craft or tick.
- **The game never waits.** If PostHog is blocked or offline, play carries on and nothing is recorded.
- Update [`public/privacy.html`](../../public/privacy.html) in the same change as anything new that is sent.

## Events

[`analytics-events.ts`](../../src/app/shared/analytics/analytics-events.ts) lists every event and is free of Angular and PostHog, so a native version can keep the same names.

| Event                | When                                       | Properties                                              |
| -------------------- | ------------------------------------------ | ------------------------------------------------------- |
| `game_started`       | A game opens                               | `start`: `new`, `continue` (main menu button) or `load` |
| `research_completed` | A technology finishes                      | `technology`                                            |
| `game_failed`        | The error screen appears                   | `stage`: `simulation`, `renderer` or `scene`            |
| `save_failed`        | Saving, loading or preparing a world fails | `operation`, `reason`                                   |
| `$exception`         | An unexpected error                        | Message and stack, once per fault and 20 per visit      |

Every event also carries `platform`, `game_version` (the commit), `team`, and for an open game `playthrough_id`, `active_minutes`, `map` and `content_version`.

## Settings

Only a production build with both settings in its environment can send anything. Development builds never can.

- CI reads the repository variables `NG_APP_POSTHOG_PROJECT_TOKEN` and `NG_APP_POSTHOG_HOST` (`https://eu.i.posthog.com`). The project token is public by design. Personal API keys are not, and are never needed by the game.
- To try it locally, set both variables in the shell and run `yarn build:prod`.
- Open the game with `?team=on` once to mark a browser as ours, which sets `team` on its events so they can be filtered out. `?team=off` clears the mark.
- "Discard client IP data" must stay on in the PostHog project, under Settings > Project > Privacy. The privacy page promises it.

## Not built yet

Milestones, play checkpoints, load times, source maps for readable stacks and the "Send error report" button are separate tasks. Scene failures currently report the message without its original stack.
