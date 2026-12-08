export type Summary = { mean: number; p50: number; p95: number; p99: number };

/** What one benchmark run writes to window.__benchResult (read by the runner). */
export interface BenchResult {
  schemaVersion: 2;
  config: {
    mode: string;
    n: number;
    arm: "A" | "B" | "C";
    seed: number;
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
  };
  /** Per frame in ms, warm-up included (index < warmupFrames is warm-up). */
  frames: {
    frameMs: number[];
    cpuMs: number[];
    updateMs: number[];
    prepareAndSubmitMs: number[];
  };
  /** Draw calls of the last frame, all passes added up. */
  drawCalls: number;
  /** Compute calls of the last frame, null in arm A (WebGLRenderer has none). */
  computeCalls: number | null;
  fingerprint: string;
  /** ISO 8601 */
  date: string;
  valid: boolean;
  warnings: string[];
  screenshotDataURL?: string;
}

declare global {
  interface Window {
    __benchResult?: BenchResult;
  }
}
