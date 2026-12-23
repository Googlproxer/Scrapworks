# WebGL and WebGPU comparison

Local experiment. It draws the real game scene with a synthetic factory on Babylon's WebGL and WebGPU engines, with buildings drawn as the game does today or merged into one instanced mesh per building kind (`batches.ts`, a prototype without picking, fading or junction arrows).

1. `yarn scenes:export`, then `node tools/render-bench/build.ts`.
2. Copy `glslang.js`, `glslang.wasm`, `twgsl.js` and `twgsl.wasm` from `packages/tools/babylonServer/public` in the Babylon.js repository into `tmp/render-bench/shaderc`. WebGPU needs them for the game's GLSL materials.
3. `node tmp/render-bench/run.mjs` opens Chrome and writes `results.json` and a picture of each case. Leave the window visible.

## Results, 23 December 2026

Radeon RX 6800 XT, Ryzen 9 7900X3D, Chrome 159, 1920 x 1080, medium shadows, camera fully zoomed out. Milliseconds per completed frame without the display's limit, run 1 / run 2.

| Scene                           | Draw calls | WebGL       | WebGPU       | WebGPU, compatibility mode off |
| ------------------------------- | ---------- | ----------- | ------------ | ------------------------------ |
| 2,000 mixed buildings, as today | 6,186      | 54.0 / 76.2 | 65.8 / 103.1 | 68.3 / 95.4                    |
| 500 mixed buildings, as today   | 1,839      | 13.3 / 14.4 | 19.1 / 18.3  | 15.7 / 14.6                    |
| 2,000 belts, as today           | 105        | 19.5 / 16.9 | 18.2 / 21.3  | 16.8 / 16.1                    |
| 2,000 mixed buildings, batched  | 111        | 1.5 / 1.2   | 1.8 / 1.5    | 1.7 / 1.4                      |
| 10,000 mixed buildings, batched | 93         | 3.9 / 3.1   | 4.1 / 3.6    | 6.2 / 3.5                      |

Main-thread time is nearly the whole frame in the unbatched scenes. The GPU timer is not comparable between backends: under WebGL it includes waiting for draw calls to arrive, and in light scenes the GPU lowers its clock. Belts are already instanced, but each one is still three Babylon objects that are checked every frame.

Changes the game itself would need for WebGPU: asynchronous engine creation, the shader translators above (2.7 MB) or WGSL versions of the painted materials, and removal of the empty clustered-light container that the Editor loader adds.
