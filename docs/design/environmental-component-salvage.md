# Environmental component salvage

Status: Future design candidate; not approved for implementation.

## Motivation

During a qualitative playtest of Scrapworks' browser-based game, the manual opening felt slow and menu-heavy. Recovering finished components from environmental wreckage was identified as a potential way to diversify activities and encourage exploration. This idea is retained separately from the opening pacing and tutorial revision; it is not required to solve the current opening problems.

## Concept

Allow the player to salvage usable components from damaged or abandoned equipment, alongside ordinary scrap. Possible sources and illustrative rewards:

| Source | Potential recoveries |
| --- | --- |
| Structural wreckage | Scrap, metal plates |
| Damaged machinery | Scrap, plates, mechanical parts |
| Electrical equipment | Wire, electrical parts |
| Derelict industrial infrastructure | A source-appropriate mixture of components |

Salvage could be finite and distributed across points of interest. Improved tools could permit access to more difficult wreckage or better recovery yields. These are candidates, not settled mechanics.

## Design principles

- Supplement manufacturing; do not replace renewable production and factory automation.
- Keep exploration optional. No unique salvage drop should gate essential research or construction.
- Make rewards legible and related to the function of the original equipment.
- Preserve material accounting and avoid repeatable salvage/dismantling exploits.
- Keep the empty-handed opening and prybar tutorial viable without relying on random component rewards.
- Consider integration with future terrain variation, abandoned industrial sites and exploration incentives, without requiring those features.

## Open questions

- Authored versus procedural wreckage placement, density and regional variation.
- Fixed, randomized or partially revealed contents and how they are communicated.
- Interaction model, tool requirements, recovery time and whether wreckage changes visually after salvage.
- Whether recovered components count toward research eligibility that currently tracks lifetime production; distinguish recovery from actual crafting in accounting and telemetry.
- Save persistence, depletion and world regeneration rules.
- Appropriate reward quantities and impact on opening and later automation balance.

## Scope boundary

Do not implement as part of the immediate opening balance/tutorial revision. No new resources, loot tables, map changes, or dependency changes are approved by this note. The current playtest timings are qualitative observations, not formal benchmarks.
