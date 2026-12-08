import * as THREE from "three";
import { waitForGlGpu } from "./gl-sync";
import { createGlGpuTimer } from "./gpu-timer";

function getRenderer(_arm: "A" | "B" | "C", gpuTimingActive: boolean) {
  const renderer = new THREE.WebGLRenderer({
    powerPreference: "high-performance",
  });
  renderer.info.autoReset = false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";

  const waitForGpu = async () => waitForGlGpu(gl);

  const gpuTimer = gpuTimingActive ? createGlGpuTimer(gl) : null;

  return {
    renderer,
    api: "webgl2" as const,
    gpuInfo: gpu,
    waitForGpu,
    gpuTimer,
  };
}

export { getRenderer, THREE };
