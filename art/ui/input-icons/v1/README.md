# Controller input icons

Outlines of controller buttons, sticks and D-pad directions for Xbox, DualShock and DualSense, used in place of button names in prompts, tab hints and the controls list.

- Source: [PromptFont](https://shinmera.com/promptfont) 1.16.0 by Shinmera (Yukari Hafner), from the npm package `promptfont`. `promptfont.ttf` is the unmodified file (SHA-256 `fa31a795e57842f6b7e182111156333bafe98336a75444005193c4ebad9c0f5f`).
- Licence: SIL Open Font License 1.1, in [LICENSE.txt](LICENSE.txt). The game ships a copy at `public/assets/ui/input-icons/LICENSE.txt` and credits the font on its attributions page. Button names and symbols remain trademarks of their owners.
- Conversion: `python3 tools/art/prepare-input-icons.py` writes the outlines, unchanged, as SVG paths to `src/app/features/controls/input-icon/input-icon-paths.ts`. The table in that script says which glyph stands for which button; add a glyph there to add an icon.
- DualShock's Share and Options have no icon, because PromptFont spells the words out too small to read. The game shows their names instead.

Kenney's CC0 [Input Prompts](https://www.kenney.nl/assets/input-prompts) is another set that covers both controller families.
