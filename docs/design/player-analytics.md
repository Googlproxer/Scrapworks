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

| Event                | When                                               | Properties                                                                                                 |
| -------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `menu_opened`        | The main menu is ready, once per visit             | `load_seconds` since the page was opened                                                                   |
| `game_started`       | The player picks a game, before it loads           | `start`: `new`, `continue` (main menu button) or `load`                                                    |
| `world_ready`        | That game can be played                            | `start`, `load_seconds` since it was picked                                                                |
| `milestone_reached`  | A step happens for the first time in a playthrough | `milestone`, `minutes_since_last`                                                                          |
| `research_completed` | A technology finishes                              | `technology`, `source`: `field`, `laboratory`, `both` or `unknown`                                         |
| `play_checkpoint`    | Every five active minutes                          | `guide_step`, `last_milestone`, `minutes_since_milestone`, `buildings`, `land_health`, `frames_per_second` |
| `game_failed`        | The error screen appears                           | `stage`: `simulation`, `renderer` or `scene`                                                               |
| `save_failed`        | Saving, loading or preparing a world fails         | `operation`, `reason`                                                                                      |
| `$exception`         | An unexpected error                                | Message, stack, `last_milestone`, `buildings` and `graphics_card`, once per fault and 20 per visit         |

Every event also carries `platform`, `game_version` (the commit), `team`, and for an open game `playthrough_id`, `active_minutes`, `map` and `content_version`. `game_started` leaves those four out, because its game is not open yet.

There is no "player left" event, because browsers often close before one can be sent. The last `play_checkpoint` shows where somebody stopped, to within five minutes.

### Milestones

[`milestones.ts`](../../src/app/features/game/play-analytics/milestones.ts) is the list. Its rules read the published world once a second, so they need no change to the simulation.

- Each is sent once per playthrough. What was reached is kept in this browser while the player shares play data, so reloading or going back to an older save does not repeat it.
- A playthrough begun before the player agreed only sends what happens afterwards. The first step then has no `minutes_since_last`.
- `minutes_since_last` and `active_minutes` count simulated time, so pauses do not count.

## Adding to it

Do this in the change that adds the feature. Then add the row or name to the [plan](https://claude.ai/artifact/519NNYXxbxeByYabKc4wqq) and mark it Live once it is published.

**A milestone** (a step on the way through the game, such as the first train):

1. Add its name to `Milestone` in [`analytics-events.ts`](../../src/app/shared/analytics/analytics-events.ts). Type checking then fails until step 2 is done.
2. Add its rule to `MILESTONE_RULES`, in the order players usually reach it. `researched`, `placed` and `made` cover most cases.

**An event** (something that can happen more than once, such as a refused placement):

1. Add its name and properties to `AnalyticsEvents`. Use a past-tense `snake_case` name, and a short list of fixed values instead of free text.
2. Call `AnalyticsService.capture`. The common properties are added for you, and it does nothing without the player's agreement. Events read from the open game belong in [`PlayAnalyticsService`](../../src/app/features/game/play-analytics/play-analytics.service.ts).
3. Add a row to the table above, and to `public/privacy.html` if it sends a new kind of detail.

**An error the game catches itself** should be passed to `AnalyticsService.captureError`. Uncaught ones are reported already.

Keep existing names and meanings. Renaming one breaks its charts and every comparison with older versions.

## Error reports

- Simulation faults carry the stack from inside the worker, and scene failures the original error.
- Players who have not agreed see **Send error report** on the error screen. It posts that one error under a random ID used for nothing else, and stores nothing.
- Production builds write source maps to `dist/scrapworks/source-maps/`, outside the published directory. The `playtest` job in CI sends them to PostHog with `hog`, which marks each script with the ID of its map, so reports show our own file names and lines.
- PostHog accepts the maps because of a trusted workload, not a key: Settings > Project > Trusted workloads, provider GitHub Actions, repository `Googlproxer/Scrapworks`, pushes to `master`, scope `error_tracking:write`. Without it the game is still published, but new reports stay unreadable.

## Settings

Only a production build with both settings in its environment can send anything. Development builds never can.

- CI reads the repository variables `NG_APP_POSTHOG_PROJECT_TOKEN` and `NG_APP_POSTHOG_HOST` (`https://eu.i.posthog.com`). The project token is public by design. Personal API keys are not, and are never needed by the game.
- To try it locally, set both variables in the shell and run `yarn build:prod`.
- Open the game with `?team=on` once to mark a browser as ours, which sets `team` on its events so they can be filtered out. `?team=off` clears the mark.
- "Discard client IP data" must stay on in the PostHog project, under Settings > Project > Privacy. The privacy page promises it.
