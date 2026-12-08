import * as THREE from "three/webgpu";
import { waitForGlGpu } from "./gl-sync";
import type { GpuTimer } from "./gpu-timer";

export type Api = "webgl2" | "webgpu";

async function getRenderer(arm: "A" | "B" | "C", gpuTimingActive: boolean) {
  const canvas = document.createElement("canvas");
  const context =
    arm === "B"
      ? (canvas.getContext("webgl2", {
          antialias: false,
          alpha: true,
          depth: true,
          stencil: false,
          powerPreference: "high-performance",
        }) ?? undefined)
      : undefined;

  const renderer = new THREE.WebGPURenderer({
    forceWebGL: arm === "B",
    powerPreference: "high-performance",
    canvas,
    context,
    // Timestamp queries cost time themselves, so only in gpuTiming runs.
    trackTimestamp: gpuTimingActive,
  });

  await renderer.init();

  const api: Api = "isWebGPUBackend" in renderer.backend ? "webgpu" : "webgl2";

  if (api === "webgl2" && arm === "C") {
    throw new Error(
      `Arm C uses the WebGL2 Backend which should not be the case.`,
    );
  }
  if (api === "webgpu" && arm === "B") {
    throw new Error(
      `Arm B uses the WebGPU Backend which should not be the case.`,
    );
  }

  let gpuInfo;
  if (api === "webgl2") {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";
    gpuInfo = gpu;
  }
  if (api === "webgpu") {
    const adapter = await navigator.gpu.requestAdapter({
      powerPreference: "high-performance",
    });
    gpuInfo = adapter?.info.description;
  }

  const waitForGpu = async () => {
    if (api === "webgpu") {
      const { device } = renderer.backend as unknown as { device: GPUDevice };
      await device.queue.onSubmittedWorkDone();
    } else {
      waitForGlGpu(renderer.getContext() as WebGL2RenderingContext);
    }
  };

  // three.js wraps every render/compute pass in timestamp queries itself
  // (WebGPU: timestamp-query, WebGL backend: EXT_disjoint_timer_query_webgl2).
  // resolveTimestampsAsync returns the sum of all queries since the last call,
  // so resolving after every frame gives that frame's GPU time.
  const gpuTimer: GpuTimer | null = gpuTimingActive
    ? {
        begin() {},
        end() {},
        async resolve() {
          const render = await renderer.resolveTimestampsAsync(
            THREE.TimestampQuery.RENDER,
          );
          const compute = await renderer.resolveTimestampsAsync(
            THREE.TimestampQuery.COMPUTE,
          );
          if (render === undefined && compute === undefined) return null;
          return (render ?? 0) + (compute ?? 0);
        },
      }
    : null;

  return { renderer, api, gpuInfo, waitForGpu, gpuTimer };
}

export { getRenderer, THREE };
