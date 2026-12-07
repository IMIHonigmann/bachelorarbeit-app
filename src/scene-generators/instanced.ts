import type { Matrix4, Object3D } from "three";
import {
  randomRange,
  n,
  spread,
  fingerPrintArray,
  scene,
  geometry,
  material,
  emMat,
  type HybridThree,
} from "../main";

export type InstancedVariant = "instanced" | "postprocessing" | "batched";

let instancePositions: Float64Array;
let instanceRotations: Float64Array;
let dummy: Object3D;
let setInstanceMatrix: (i: number, matrix: Matrix4) => void;
let markInstancesDirty: () => void;

function createInstancedMeshes(THREE: HybridThree, variant: InstancedVariant) {
  const emissiveCount = variant === "postprocessing" ? Math.floor(n / 8) : 0;
  const normalCount = n - emissiveCount;
  const normal = new THREE.InstancedMesh(geometry, material, normalCount);
  const glowing = new THREE.InstancedMesh(geometry, emMat, emissiveCount);

  setInstanceMatrix = (i, matrix) => {
    if (i < normalCount) normal.setMatrixAt(i, matrix);
    else glowing.setMatrixAt(i - normalCount, matrix);
  };
  markInstancesDirty = () => {
    normal.instanceMatrix.needsUpdate = true;
    glowing.instanceMatrix.needsUpdate = true;
  };

  scene.add(normal);
  if (emissiveCount > 0) scene.add(glowing);
}

function createBatchedMesh(THREE: HybridThree) {
  const vertexCount = geometry.attributes.position.count;
  const indexCount = geometry.index?.count ?? vertexCount;
  const batched = new THREE.BatchedMesh(n, vertexCount, indexCount, material);
  batched.perObjectFrustumCulled = false;
  batched.sortObjects = false;

  const geometryId = batched.addGeometry(geometry);
  for (let i = 0; i < n; i++) batched.addInstance(geometryId);

  setInstanceMatrix = (i, matrix) => batched.setMatrixAt(i, matrix);
  markInstancesDirty = () => {};

  scene.add(batched);
}

export function createMeshSceneContent(
  THREE: HybridThree,
  variant: InstancedVariant,
) {
  instancePositions = new Float64Array(n * 3);
  instanceRotations = new Float64Array(n * 3);
  dummy = new THREE.Object3D();
  if (variant === "batched") createBatchedMesh(THREE);
  else createInstancedMeshes(THREE, variant);

  let offset = 0;
  const r = randomRange;

  for (let i = 0; i < n; i++) {
    dummy.position.set(r(spread), r(spread), r(spread));
    dummy.rotation.set(r(spread), r(spread), r(spread));
    dummy.updateMatrix();
    setInstanceMatrix(i, dummy.matrix);

    instanceRotations.set(
      [dummy.rotation.x, dummy.rotation.y, dummy.rotation.z],
      i * 3,
    );
    instancePositions.set(
      [dummy.position.x, dummy.position.y, dummy.position.z],
      i * 3,
    );

    fingerPrintArray[offset + 0] = dummy.position.x;
    fingerPrintArray[offset + 1] = dummy.position.y;
    fingerPrintArray[offset + 2] = dummy.position.z;
    fingerPrintArray[offset + 3] = dummy.rotation.x;
    fingerPrintArray[offset + 4] = dummy.rotation.y;
    fingerPrintArray[offset + 5] = dummy.rotation.z;
    offset += 6;
  }

  markInstancesDirty();
}

export function rotateInstanced(rotationStep: number) {
  for (let i = 0; i < n; i++) {
    const j = i * 3;
    instanceRotations[j] += rotationStep;
    instanceRotations[j + 1] += rotationStep;

    dummy.rotation.set(
      instanceRotations[j],
      instanceRotations[j + 1],
      instanceRotations[j + 2],
    );
    dummy.position.set(
      instancePositions[j],
      instancePositions[j + 1],
      instancePositions[j + 2],
    );
    dummy.updateMatrix();
    setInstanceMatrix(i, dummy.matrix);
  }
  markInstancesDirty();
}
