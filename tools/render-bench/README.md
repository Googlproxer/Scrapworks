# Render benchmark

Local only. It draws the real game scene with a synthetic factory and times each frame with the display's limit removed. It can also compare Babylon's WebGL and WebGPU engines.

1. `yarn scenes:export`, then `node tools/render-bench/build.ts`.
2. `node tmp/render-bench/run.ts` opens Chrome and writes `results.json` and a picture of each case. Leave the window visible.

- `--webgpu` adds the WebGPU cases. They need Babylon's shader translators for the game's GLSL materials: copy `glslang.js`, `glslang.wasm`, `twgsl.js` and `twgsl.wasm` from `packages/tools/babylonServer/public` in the Babylon.js repository into `tmp/render-bench/shaderc`.
- `--quick` draws one small factory, to check that the page works.
- `--headless` uses Playwright's Chromium with a software renderer. Set `CHROMIUM` to use another one. Its times are not comparable.

Current results are in the [large factory plan](../../docs/plans/large-factory-engine.md#drawing-buildings-in-batches).

## WebGL or WebGPU, 23 December 2026

Measured before buildings were drawn in batches, on a Radeon RX 6800 XT and Ryzen 9 7900X3D in Chrome 159, at 1920 x 1080 with medium shadows and the camera fully zoomed out. Milliseconds per frame, run 1 / run 2. The batched rows are a prototype that only drew.

| Scene                           | WebGL       | WebGPU       | WebGPU, compatibility mode off |
| ------------------------------- | ----------- | ------------ | ------------------------------ |
| 2,000 mixed buildings           | 54.0 / 76.2 | 65.8 / 103.1 | 68.3 / 95.4                    |
| 500 mixed buildings             | 13.3 / 14.4 | 19.1 / 18.3  | 15.7 / 14.6                    |
| 2,000 belts                     | 19.5 / 16.9 | 18.2 / 21.3  | 16.8 / 16.1                    |
| 2,000 mixed buildings, batched  | 1.5 / 1.2   | 1.8 / 1.5    | 1.7 / 1.4                      |
| 10,000 mixed buildings, batched | 3.9 / 3.1   | 4.1 / 3.6    | 6.2 / 3.5                      |

WebGPU was not faster. Main-thread time was nearly the whole frame, and batching removed most of it on both. The GPU timer is not comparable between the two: under WebGL it includes waiting for draw calls to arrive.

To switch, the game would need asynchronous engine creation, the shader translators (2.7 MB) or WGSL versions of the painted materials, and removal of the empty clustered-light container that the Editor loader adds.
