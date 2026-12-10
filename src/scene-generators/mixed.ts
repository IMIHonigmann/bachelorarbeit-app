import type {
  DirectionalLight,
  Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";
import type { WebGPURenderer } from "three/webgpu";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import houseUrl from "../assets/models/house.glb?url";
import type { HybridThree } from "../main";

// S5: a realistic mixed scene. n copies of a glTF model (6 meshes with PBR
// materials, scripts/generate-house-glb.ts) on a ground plane, lit by a sun
// that casts shadows. Every frame the sun moves, so the shadow map is
// rendered again: per frame a shadow pass and a main pass over all meshes.
//
// Loaded via dynamic import() from main.ts, so it must only import types from main.ts.

const SPACING = 5;
const SHADOW_MAP_SIZE = 2048;

type MixedSceneParams = {
  THREE: HybridThree;
  renderer: WebGLRenderer | WebGPURenderer;
  scene: Scene;
  camera: PerspectiveCamera;
  n: number;
  randomRange: (max: number) => number;
  fingerPrintArray: Float64Array;
};

export async function createMixedScene({
  THREE,
  renderer,
  scene,
  camera,
  n,
  randomRange,
  fingerPrintArray,
}: MixedSceneParams) {
  renderer.shadowMap.enabled = true;
  // The default of both renderers, set explicitly so it stays the same.
  renderer.shadowMap.type = THREE.PCFShadowMap;

  // Loading and parsing the model counts into sceneBuildTime.
  const gltf = await new GLTFLoader().loadAsync(houseUrl);
  const model: Object3D = gltf.scene;
  model.traverse((child) => {
    child.castShadow = true;
    child.receiveShadow = true;
  });

  // Grid with jitter; position xyz + rotation xyz go into the fingerprint.
  const side = Math.ceil(Math.sqrt(n));
  const extent = side * SPACING;
  for (let i = 0; i < n; i++) {
    const house = model.clone();
    house.position.set(
      (i % side) * SPACING - extent / 2 + SPACING / 2 + randomRange(1),
      0,
      Math.floor(i / side) * SPACING -
        extent / 2 +
        SPACING / 2 +
        randomRange(1),
    );
    house.rotation.y = randomRange(Math.PI);
    // Static from here on: no matrix update per frame.
    house.updateMatrixWorld(true);
    house.matrixAutoUpdate = false;
    house.traverse((child) => (child.matrixAutoUpdate = false));
    scene.add(house);

    fingerPrintArray.set(
      [
        house.position.x,
        house.position.y,
        house.position.z,
        house.rotation.x,
        house.rotation.y,
        house.rotation.z,
      ],
      i * 6,
    );
  }

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(extent + 20, extent + 20),
    new THREE.MeshStandardMaterial({ color: 0x6b8f4e, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  scene.background = new THREE.Color(0x9cc4e4);
  scene.add(new THREE.HemisphereLight(0xdfefff, 0x4a5a3a, 1.0));

  const sun: DirectionalLight = new THREE.DirectionalLight(0xfff2dd, 2.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(SHADOW_MAP_SIZE, SHADOW_MAP_SIZE);
  sun.shadow.bias = -0.0005;
  const half = extent / 2 + 5;
  Object.assign(sun.shadow.camera, {
    left: -half,
    right: half,
    top: half,
    bottom: -half,
    near: 1,
    far: extent * 3 + 50,
  });
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun, sun.target);

  // Oblique view from above that fits the whole grid.
  camera.position.set(0, extent * 0.8 + 6, extent * 1.0 + 8);
  camera.far = extent * 5 + 100;
  camera.updateProjectionMatrix();
  camera.lookAt(0, 0, 0);

  const sunDistance = extent + 20;
  let sunAngle = 0;
  const placeSun = () => {
    sun.position.set(
      Math.cos(sunAngle) * sunDistance,
      sunDistance * 0.8,
      Math.sin(sunAngle) * sunDistance,
    );
  };
  placeSun();

  return (rotationStep: number) => {
    sunAngle += rotationStep;
    placeSun();
  };
}
