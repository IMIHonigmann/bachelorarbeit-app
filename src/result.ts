import type { MemorySnapshot } from "./memory";

export type Summary = { mean: number; p50: number; p95: number; p99: number };

/** What one benchmark run writes to window.__benchResult (read by the runner). */
export interface BenchResult {
  schemaVersion: 3;
  config: {
    mode: string;
    n: number;
    arm: "A" | "B" | "C";
    seed: number;
    /** Set by the runner: "cold" = fresh browser profile, "warm" = same page loaded once before. */
    cache: string | null;
    /** GPU timing runs pace the frame loop to the GPU, their frame times are not comparable. */
    gpuTiming: boolean;
  };
  /** All values in ms. timeToFirstFrame counts from navigation start. */
  startup: {
    navToMain: number;
    moduleLoad: number;
    rendererInitTime: number;
    sceneBuildTime: number;
    /** CPU time of the first render() call (it only submits the work). */
    firstFrame: number;
    /** From the start of the first render() until the GPU has finished it. */
    firstFrameGpu: number;
    timeToFirstFrame: number;
  };
  environment: {
    api: "webgl2" | "webgpu";
    gpuInfo: string;
    userAgent: string;
    threeRevision: string;
    crossOriginIsolated: boolean;
    /** Of the monitor / browser window. */
    devicePixelRatio: number;
    /** What the renderer really uses (fixed to 1). */
    pixelRatio: number;
    viewport: { width: number; height: number };
    /** Size of the drawing buffer in pixels. */
    canvas: { width: number; height: number };
  };
  warmupFrames: number;
  sampleFrames: number;
  /** Over the sample frames only (warm-up excluded). */
  summary: {
    frame: Summary;
    cpu: Summary;
    update: Summary;
    preparationAndSubmission: Summary;
    /** GPU time per frame, only in gpuTiming runs. */
    gpu: Summary | null;
  };
  /** Per frame in ms, warm-up included (index < warmupFrames is warm-up). */
  frames: {
    frameMs: number[];
    cpuMs: number[];
    updateMs: number[];
    prepareAndSubmitMs: number[];
    /** Only in gpuTiming runs; null entries are frames without a valid GPU time. */
    gpuMs: (number | null)[] | null;
  };
  /** Draw calls of the last frame, all passes added up. */
  drawCalls: number;
  /** Compute calls of the last frame, null in arm A (WebGLRenderer has none). */
  computeCalls: number | null;
  fingerprint: string;
  /** Taken after the last frame (see memory.ts). */
  memory: MemorySnapshot;
  /** ISO 8601 */
  date: string;
  valid: boolean;
  warnings: string[];
  screenshotDataURL?: string;
}

declare global {
  interface Window {
    __benchResult?: BenchResult;
    /** Set once the first frame is finished on the GPU (used by the runner for warm starts). */
    __firstFrameDone?: boolean;
  }
}
