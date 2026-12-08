import * as THREE from "three";
import { waitForGlGpu } from "./gl-sync";

function getRenderer() {
  const renderer = new THREE.WebGLRenderer({
    powerPreference: "high-performance",
  });
  renderer.info.autoReset = false;
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : "unknown";

  const waitForGpu = async () => waitForGlGpu(gl);

  return { renderer, api: "webgl2" as const, gpuInfo: gpu, waitForGpu };
}

export { getRenderer, THREE };
