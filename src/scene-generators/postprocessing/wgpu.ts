import * as THREE from "three/webgpu";
import { pass, renderOutput } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import type { PostSceneFactory } from "./types";

export const createPostScene_WGPU: PostSceneFactory<THREE.WebGPURenderer> = ({
  renderer,
  scene,
  camera,
  postParams,
}) => {
  const renderPipeline = new THREE.RenderPipeline(renderer);

  const scenePass = pass(scene, camera);
  const scenePassColor = scenePass.getTextureNode("output");

  const bloomPass = bloom(
    scenePassColor,
    postParams.strength,
    postParams.radius,
    postParams.threshold,
  );
  const bloomNode = scenePassColor.add(bloomPass);

  renderPipeline.outputColorTransform = false;

  renderPipeline.outputNode = fxaa(renderOutput(bloomNode));

  return {
    render: () => renderPipeline.render(),
    setSize: () => {},
  };
};
