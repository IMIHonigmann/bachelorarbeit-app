import type { Mesh, WebGLRenderer } from "three";
import type { WebGPURenderer } from "three/webgpu";
import "./style.css";
import { mulberry32 } from "./deterministic-random";
import {
  createMeshSceneContent,
  rotateInstanced,
} from "./scene-generators/instanced";
import {
  createNonInstancedSceneContent,
  rotateNonInstanced,
} from "./scene-generators/noninstanced";
import {
  createParticleScene_CPU,
  moveParticles,
} from "./scene-generators/compute/cpu-implementation";
import type {
  PostParams,
  PostProcessor,
} from "./scene-generators/postprocessing/types";
import type { BenchResult, Summary } from "./result";
import { takeMemorySnapshot } from "./memory";

const navToMain = performance.now();

const params = new URLSearchParams(window.location.search);
const nParam = params.get("n") ?? 1000;
export const n = Number(nParam);
if (Number.isNaN(n)) {
  throw new Error(`Parameter "${nParam}" is not a number`);
}
if (n < 1) {
  throw new Error(
    `Parameter "${nParam}" is less than 1 or is a null accidentally converted to 0`,
  );
}
if (!Number.isInteger(n)) {
  throw new Error(`Parameter "${nParam}" is not a whole number`);
}

const arm = params.get("arm") ?? "C";
if (arm !== "A" && arm !== "B" && arm !== "C") {
  throw new Error(`${arm} is not a valid arm`);
}

const seed = Number(params.get("seed") ?? 67);

if (Number.isNaN(seed)) {
  throw new Error(`Your seed is NaN did you pass a string?`);
}

if (!Number.isInteger(seed)) {
  throw new Error(
    `Your seed ${seed} is supposed to be an integer. Floats are not allowed.`,
  );
}

const MAX_SEED = 2 ** 32 - 1;
if (seed > MAX_SEED) {
  throw new Error(
    `Your seed ${seed} is a value bigger than ${MAX_SEED} and would secretly cause duplicate seeds. Aborting. (Choose a smaller number)`,
  );
}

const mode = params.get("mode");

if (
  mode !== "noninstanced" &&
  mode !== "instanced" &&
  mode !== "compute" &&
  mode !== "postprocessing" &&
  mode !== "batched" &&
  mode !== "gltf"
) {
  throw new Error(`Your selected mode ${mode} is not a valid parameter.`);
}

const gpuTimingActive = params.get("gpuTiming") === "1";
// Only recorded, set by the runner ("cold" | "warm").
const cache = params.get("cache");

const deterministicRandom = mulberry32(seed);

let isRunValid = !document.hidden;
console.log(
  `Note: Don't switch tabs now for valid results. \n Run is currently considered ${isRunValid ? "valid" : "invalid"}`,
);

document.addEventListener("visibilitychange", () => {
  if (!isRunValid) return;
  isRunValid = false;
  console.log(
    "WARNING: You hid the page and therefore the run will be considered invalid",
  );
});

const moduleStart = performance.now();
const { THREE, getRenderer } =
  arm == "A" ? await import("./arms/classic") : await import("./arms/wgpu");

// Scene modules that only one arm may load (they import three, three/webgpu,
// three/tsl or addons). Loaded here so moduleLoad covers everything the arm needs.
const particlesTSL =
  mode === "compute" && arm !== "A"
    ? await import("./scene-generators/compute/tsl-implementation")
    : null;
const postGL =
  mode === "postprocessing" && arm === "A"
    ? await import("./scene-generators/postprocessing/classic")
    : null;
const postWGPU =
  mode === "postprocessing" && arm !== "A"
    ? await import("./scene-generators/postprocessing/wgpu")
    : null;
const mixedScene =
  mode === "gltf" ? await import("./scene-generators/mixed") : null;
const moduleLoad = performance.now() - moduleStart;

export type HybridThree = typeof THREE;

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("App root element #app not found");
}

export function randomRange(max: number) {
  return deterministicRandom() * max * 2 - max;
}

const rendererInitStart = performance.now();
const { renderer, api, gpuInfo, waitForGpu, gpuTimer } = await getRenderer(
  arm,
  gpuTimingActive,
);
const rendererInitTime = performance.now() - rendererInitStart;

console.log(nParam, renderer);
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
app.appendChild(renderer.domElement);

const sceneBuildStart = performance.now();
export const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.1,
  1000,
);

export const geometry = new THREE.BoxGeometry(1, 1, 1);
export const material = new THREE.MeshStandardMaterial({
  color: 0x00aaff,
  roughness: 0.5,
  metalness: 0.2,
});
export const emMat = new THREE.MeshStandardMaterial({
  color: 0x00aaff,
  roughness: 0.5,
  metalness: 0.2,
  emissive: 0xff4400,
  emissiveIntensity: 2,
});

export const spread = Math.cbrt(n) * 2;
export const meshArray: Mesh[] = new Array();

const fingerPrintArrayLength = n * (mode === "compute" ? 4 : 6);
export const fingerPrintArray = new Float64Array(fingerPrintArrayLength);

const gravity = -0.01;
const floorY = -30;
const bounciness = 0.9;

let post: PostProcessor | null = null;
let updateParticles: () => void = () => {};
let updateMixed: (rotationStep: number) => void = () => {};

switch (mode) {
  case "noninstanced":
    createNonInstancedSceneContent(THREE);
    break;
  case "instanced":
    createMeshSceneContent(THREE, "instanced");
    break;
  case "batched":
    createMeshSceneContent(THREE, "batched");
    break;
  case "compute": {
    if (particlesTSL) {
      updateParticles = particlesTSL.createParticleScene_TSL({
        renderer: renderer as WebGPURenderer,
        scene,
        n,
        spread,
        randomRange,
        fingerPrintArray,
        gravity,
        floorY,
        bounciness,
      });
    } else {
      createParticleScene_CPU(THREE);
      updateParticles = () => moveParticles(gravity, floorY, bounciness);
    }
    break;
  }
  case "postprocessing": {
    const postParams: PostParams = {
      threshold: 0.75,
      strength: 1,
      radius: 0.8,
    };
    const common = {
      scene,
      camera,
      postParams,
    };
    createMeshSceneContent(THREE, "postprocessing");
    if (postGL) {
      post = postGL.createPostScene_GL({
        ...common,
        renderer: renderer as WebGLRenderer,
      });
    } else if (postWGPU) {
      post = postWGPU.createPostScene_WGPU({
        ...common,
        renderer: renderer as WebGPURenderer,
      });
    }
    break;
  }
  case "gltf": {
    updateMixed = await mixedScene!.createMixedScene({
      THREE,
      renderer,
      scene,
      camera,
      n,
      randomRange,
      fingerPrintArray,
    });
    break;
  }
}

const sceneBuildTime = performance.now() - sceneBuildStart;

const hashBuffer = await crypto.subtle.digest("SHA-256", fingerPrintArray);
const hash = new Uint8Array(hashBuffer).toHex();

// The mixed scene brings its own camera position and lights.
if (mode !== "gltf") {
  camera.position.z = spread * 3.5;

  const ambientLight = new THREE.AmbientLight(0xffffff, 1.2);
  scene.add(ambientLight);

  const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
  directionalLight.position.set(3, 3, 5);
  scene.add(directionalLight);
}

const timer = new THREE.Timer();

const WARMUP = 120;
const SAMPLES = 600;
const TOTAL_FRAMES = WARMUP + SAMPLES;
const frameMs = new Float64Array(TOTAL_FRAMES);
const cpuMs = new Float64Array(TOTAL_FRAMES);
const updateMs = new Float64Array(TOTAL_FRAMES);
const prepareAndSubmitMs = new Float64Array(TOTAL_FRAMES);
const gpuMs = new Float64Array(TOTAL_FRAMES).fill(NaN);
let frame = 0;

const THROTTLED_P50_MS = 900;

function summarize(values: Float64Array): Summary {
  const sorted = values.slice().sort();
  const at = (q: number) => sorted[Math.floor(q * (sorted.length - 1))];
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;

  return { mean, p50: at(0.5), p95: at(0.95), p99: at(0.99) };
}

function summarizeValid(values: Float64Array): Summary | null {
  const valid = values.filter((v) => !Number.isNaN(v));
  return valid.length > 0 ? summarize(valid) : null;
}

const startup = {
  navToMain,
  moduleLoad,
  rendererInitTime,
  sceneBuildTime,
  firstFrame: 0,
  firstFrameGpu: 0,
  timeToFirstFrame: 0,
};
let waitingForGpu = false;

renderer.setAnimationLoop((time) => {
  if (waitingForGpu) return;
  const cpuStart = performance.now();
  if (!("isWebGPURenderer" in renderer)) renderer.info.reset();
  timer.update(time);
  const deltaSeconds = Math.max(0, timer.getDelta());

  const rotationStep = 0.01;

  const updateStart = performance.now();
  switch (mode) {
    case "noninstanced":
      rotateNonInstanced(rotationStep);
      break;
    case "instanced":
      rotateInstanced(rotationStep);
      break;
    case "batched":
      rotateInstanced(rotationStep);
      break;
    case "compute":
      updateParticles();
      break;
    case "postprocessing":
      rotateInstanced(rotationStep);
      break;
    case "gltf":
      updateMixed(rotationStep);
      break;
  }

  const renderStart = performance.now();
  gpuTimer?.begin();
  if (post) post.render();
  else renderer.render(scene, camera);
  gpuTimer?.end();

  // measuring shenanigans
  const cpuEnd = performance.now();

  const waits: Promise<void>[] = [];

  if (frame === 0) {
    startup.firstFrame = cpuEnd - renderStart;
    waits.push(
      waitForGpu().then(() => {
        const now = performance.now();
        startup.firstFrameGpu = now - renderStart;
        startup.timeToFirstFrame = now;
        window.__firstFrameDone = true;
      }),
    );
  }

  if (gpuTimer) {
    const gpuFrame = frame;
    waits.push(
      gpuTimer.resolve().then((ms) => {
        gpuMs[gpuFrame] = ms ?? NaN;
      }),
    );
  }

  if (waits.length > 0) {
    waitingForGpu = true;
    void Promise.all(waits).then(() => {
      waitingForGpu = false;
    });
  }

  frameMs[frame] = deltaSeconds * 1000;
  cpuMs[frame] = cpuEnd - cpuStart;
  updateMs[frame] = renderStart - updateStart;
  prepareAndSubmitMs[frame] = cpuEnd - renderStart;

  frame++;

  if (frame === TOTAL_FRAMES) {
    renderer.setAnimationLoop(null);
    const screenshotDataURL = renderer.domElement.toDataURL();

    const drawCalls =
      "isWebGPURenderer" in renderer
        ? renderer.info.render.drawCalls
        : renderer.info.render.calls;

    const computeCalls =
      "isWebGPURenderer" in renderer ? renderer.info.compute.frameCalls : null;

    void Promise.all(waits).then(async () => {
      const memory = await takeMemorySnapshot(renderer.info.memory);

      const samples = (values: Float64Array) => values.subarray(WARMUP);
      const frameSummary = summarize(samples(frameMs));

      const warnings: string[] = [];
      if (!isRunValid)
        warnings.push("The window turned hidden during the run.");
      const throttled = frameSummary.p50 >= THROTTLED_P50_MS;
      if (throttled) {
        warnings.push(
          `Median frame time ${frameSummary.p50.toFixed(0)} ms: the page was probably throttled.`,
        );
      }
      if (gpuTimingActive) {
        warnings.push(
          gpuTimer
            ? "GPU timing run: the frame loop waits for every GPU result, frame times are not comparable to normal runs."
            : "GPU timing requested but not available on this backend.",
        );
      }
      if (!crossOriginIsolated) {
        warnings.push(
          "Page is not cross-origin isolated: performance.now() is coarsened to 100 µs.",
        );
      }

      const result: BenchResult = {
        schemaVersion: 3,
        config: { mode, n, arm, seed, cache, gpuTiming: gpuTimingActive },
        startup,
        environment: {
          api,
          gpuInfo: String(gpuInfo),
          userAgent: navigator.userAgent,
          threeRevision: THREE.REVISION,
          crossOriginIsolated,
          devicePixelRatio: window.devicePixelRatio,
          pixelRatio: renderer.getPixelRatio(),
          viewport: { width: window.innerWidth, height: window.innerHeight },
          canvas: {
            width: renderer.domElement.width,
            height: renderer.domElement.height,
          },
        },
        warmupFrames: WARMUP,
        sampleFrames: SAMPLES,
        summary: {
          frame: frameSummary,
          cpu: summarize(samples(cpuMs)),
          update: summarize(samples(updateMs)),
          preparationAndSubmission: summarize(samples(prepareAndSubmitMs)),
          gpu: gpuTimer ? summarizeValid(samples(gpuMs)) : null,
        },
        frames: {
          frameMs: Array.from(frameMs),
          cpuMs: Array.from(cpuMs),
          updateMs: Array.from(updateMs),
          prepareAndSubmitMs: Array.from(prepareAndSubmitMs),
          gpuMs: gpuTimer
            ? Array.from(gpuMs, (v) => (Number.isNaN(v) ? null : v))
            : null,
        },
        drawCalls,
        computeCalls,
        fingerprint: hash,
        memory,
        date: new Date().toISOString(),
        valid: isRunValid && !throttled,
        warnings,
        screenshotDataURL,
      };
      window.__benchResult = result;
      console.log("Benchmark results have been written!");
      console.log(window.__benchResult);
    });
  }
});

window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  post?.setSize(window.innerWidth, window.innerHeight);
});
