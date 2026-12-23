import { Engine } from '@babylonjs/core/Engines/engine';
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine';
import '@babylonjs/core/Engines/WebGPU/Extensions/index';
import '@babylonjs/core/Engines/Extensions/engine.query';
import '@babylonjs/core/Engines/AbstractEngine/abstractEngine.timeQuery';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { EngineInstrumentation } from '@babylonjs/core/Instrumentation/engineInstrumentation';
import { SceneInstrumentation } from '@babylonjs/core/Instrumentation/sceneInstrumentation';
import { Scene } from '@babylonjs/core/scene';
import { Subject } from 'rxjs';
import type { WorldDefinition, WorldView } from '../../src/contracts/world';
import { loadEditorScene } from '../../src/game/assets/load-editor-scene';
import { loadCharacter } from '../../src/game/assets/load-character';
import { WorldScene } from '../../src/game/views/world-scene';
import { Feed, factory } from './fixture';
import { batchBuildings } from './batches';

/** The same game scene, drawn by the backend the game uses today or by a WebGPU candidate. */
export type Backend = 'webgl' | 'webgpu' | 'webgpu-fast';

export interface Case {
  readonly backend: Backend;
  readonly buildings: number;
  readonly mix: 'belts' | 'mixed';
  readonly batched: boolean;
  readonly frames?: number;
  /** 1920 x 1080 unless a slow software renderer needs less. */
  readonly width?: number;
  readonly settle?: number;
  readonly keepEmptyLights?: boolean;
}

export interface Result extends Case {
  /** Time per completed frame with the display's frame limit removed: the number that decides FPS. */
  readonly frameMs: number;
  readonly frameMsRuns: readonly number[];
  /** Main-thread time inside scene.render(), and the frames that also apply a simulation update. */
  readonly cpuMs: number;
  readonly cpuTickMs: number;
  readonly gpuMs: number | null;
  readonly drawCalls: number;
  readonly meshes: number;
  readonly adapter: string;
  readonly errors: readonly string[];
  /** The last frame, to check that every backend drew the same picture. */
  readonly image: string;
}

/** The simulation publishes 20 times a second, so one drawn frame in three at 60 FPS. */
const FRAMES_PER_TICK = 3;

const median = (values: readonly number[]) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

const channel = new MessageChannel();
const nextTask = () =>
  new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });
const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function createEngine(canvas: HTMLCanvasElement, backend: Backend): Promise<AbstractEngine> {
  if (backend === 'webgl') return new Engine(canvas, true);
  const engine = new WebGPUEngine(canvas, {
    antialias: true,
    // Only for the GPU timer.
    enableAllFeatures: true,
    // The game's painted materials are GLSL, so WebGPU needs Babylon's translators for them.
    glslangOptions: {
      jsPath: new URL('shaderc/glslang.js', document.baseURI).href,
      wasmPath: new URL('shaderc/glslang.wasm', document.baseURI).href,
    },
    twgslOptions: {
      jsPath: new URL('shaderc/twgsl.js', document.baseURI).href,
      wasmPath: new URL('shaderc/twgsl.wasm', document.baseURI).href,
    },
  });
  await engine.initAsync();
  if (backend === 'webgpu-fast') engine.compatibilityMode = false;
  return engine;
}

function adapterName(engine: AbstractEngine): string {
  if (!engine.isWebGPU) return (engine as Engine).getGlInfo().renderer;
  const info = (engine as WebGPUEngine)._device.adapterInfo;
  return [info.vendor, info.architecture, info.device, info.description].filter(Boolean).join(' ');
}

/** Wait until the GPU has finished everything submitted so far. */
async function finish(engine: AbstractEngine): Promise<void> {
  if (engine.isWebGPU) await (engine as WebGPUEngine)._device.queue.onSubmittedWorkDone();
  else {
    const gl = (engine as Engine)._gl;
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  }
}

export async function run(host: HTMLElement, options: Case): Promise<Result> {
  const WIDTH = options.width ?? 1920;
  const HEIGHT = Math.round((WIDTH * 9) / 16);
  const errors: string[] = [];
  const report = (event: ErrorEvent) => errors.push(event.message);
  window.addEventListener('error', report);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.style.cssText = `display:block;width:${WIDTH / devicePixelRatio}px;height:${HEIGHT / devicePixelRatio}px`;
  host.replaceChildren(canvas);
  const engine = await createEngine(canvas, options.backend);
  engine.setSize(WIDTH, HEIGHT, true);
  if (engine.isWebGPU)
    (engine as WebGPUEngine)._device.addEventListener('uncapturederror', (event) =>
      errors.push((event as GPUUncapturedErrorEvent).error.message.slice(0, 300)),
    );
  const scene = new Scene(engine);
  let world: WorldScene | undefined;
  try {
    const definition = (await (
      await fetch(new URL('scene/worlds/game.json', document.baseURI))
    ).json()) as WorldDefinition;
    const assets = await loadEditorScene(scene, 'Game');
    assets.addAllToScene();
    // The Editor loader adds an empty clustered-light container. Babylon binds nothing for it, which
    // WebGPU rejects in GLSL materials, so it is left out of both sides.
    if (!options.keepEmptyLights)
      for (const light of scene.lights.filter(
        (l) => l.getClassName() === 'ClusteredLightContainer',
      ))
        light.dispose();
    const feed = new Feed(definition, factory(definition, options.buildings, options.mix));
    let view: WorldView = feed.next();
    world = await WorldScene.create(
      scene,
      definition,
      {
        session: {
          initialize: () => Promise.resolve(),
          registerCompletedTickHandler: () => () => undefined,
          frame: () => view,
          completeFrame: () => undefined,
          suspend: () => undefined,
          isSimulationActive: () => true,
        },
        selection: new Subject(),
        placementFeedback: new Subject(),
        deconstructionFeedback: new Subject(),
      },
      loadCharacter,
    );
    const current = world;
    const render = () => {
      current.beginFrame(
        { context: null, revision: 0, states: {} },
        1 / 60,
        false,
        { x: 0, y: 0 },
        () => true,
        true,
      );
      engine.beginFrame();
      scene.render();
      engine.endFrame();
      current.endFrame();
    };
    await scene.whenReadyAsync();
    render();
    // Zoomed out as far as the game allows, looking down enough to keep the whole factory in view.
    const camera = current.camera.camera;
    camera.radius = 4800;
    camera.beta = 0.75;
    if (options.batched) batchBuildings(scene, feed.buildings, (id) => current.entities.mesh(id));
    // Terrain chunks stream in over the first frames, and shaders compile in the background.
    for (let i = 0; i < (options.settle ?? 90); i++) {
      if (i % FRAMES_PER_TICK === 0) view = feed.next();
      render();
      await nextFrame();
    }
    await scene.whenReadyAsync();
    const drawCalls = new SceneInstrumentation(scene);
    render();
    const draws = drawCalls.drawCallsCounter.current;
    drawCalls.dispose();
    await finish(engine);

    const frames = options.frames ?? 60;
    const runs: number[] = [];
    const plain: number[] = [];
    const ticks: number[] = [];
    // One warm-up run is dropped.
    for (let repeat = 0; repeat < 6; repeat++) {
      await nextFrame();
      const begin = performance.now();
      for (let i = 0; i < frames; i++) {
        const tick = i % FRAMES_PER_TICK === 0;
        if (tick) view = feed.next();
        const start = performance.now();
        render();
        if (repeat) (tick ? ticks : plain).push(performance.now() - start);
        await nextTask();
      }
      await finish(engine);
      if (repeat) runs.push((performance.now() - begin) / frames);
    }

    // Timer queries cost time of their own, so the GPU is timed separately.
    let gpuMs: number | null = null;
    const instrumentation = new EngineInstrumentation(engine);
    instrumentation.captureGPUFrameTime = true;
    const gpu: number[] = [];
    for (let i = 0; i < 40; i++) {
      render();
      await nextFrame();
      const value = instrumentation.gpuFrameTimeCounter.current * 1e-6;
      if (i > 10 && value > 0) gpu.push(value);
    }
    if (gpu.length) gpuMs = median(gpu);
    instrumentation.dispose();
    await nextFrame();
    render();
    const image = canvas.toDataURL('image/jpeg', 0.9);
    return {
      ...options,
      frameMs: median(runs),
      frameMsRuns: runs,
      cpuMs: median(plain),
      cpuTickMs: median(ticks),
      gpuMs,
      drawCalls: draws,
      meshes: scene.meshes.length,
      adapter: adapterName(engine),
      errors: [...new Set(errors)].slice(0, 5),
      image,
    };
  } finally {
    window.removeEventListener('error', report);
    if (!(globalThis as { keepBenchScene?: boolean }).keepBenchScene) {
      world?.dispose();
      scene.dispose();
      engine.dispose();
      canvas.remove();
    }
  }
}

Object.assign(globalThis, { runRenderBench: run });
