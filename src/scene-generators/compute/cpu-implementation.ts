import {
  n,
  scene,
  randomRange,
  spread,
  type HybridThree,
  fingerPrintArray,
} from "../../main";

let positionAttribute: InstanceType<HybridThree["BufferAttribute"]>;
let velocities: Float32Array<ArrayBuffer>;

export function createParticleScene_CPU(THREE: HybridThree) {
  const positions = new Float32Array(n * 3);
  velocities = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    positions[i * 3 + 0] = randomRange(spread);
    positions[i * 3 + 1] = randomRange(spread);
    positions[i * 3 + 2] = randomRange(spread);
    velocities[i] = 0;

    fingerPrintArray[i * 4 + 0] = positions[i * 3 + 0];
    fingerPrintArray[i * 4 + 1] = positions[i * 3 + 1];
    fingerPrintArray[i * 4 + 2] = positions[i * 3 + 2];
    fingerPrintArray[i * 4 + 3] = velocities[i];
  }

  const geometry = new THREE.BufferGeometry();
  positionAttribute = new THREE.BufferAttribute(positions, 3);
  geometry.setAttribute("position", positionAttribute);

  const material = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 1,
    sizeAttenuation: false,
  });

  const points = new THREE.Points(geometry, material);
  scene.add(points);
}

export function moveParticles(
  gravity: number,
  floorY: number,
  bounciness: number,
) {
  const gravity_32 = Math.fround(gravity);
  const floorY_32 = Math.fround(floorY);
  const bounciness_32 = Math.fround(bounciness);

  const positions = positionAttribute.array;
  for (let i = 0; i < n; i++) {
    velocities[i] += gravity_32;
    positions[i * 3 + 1] += velocities[i];
    if (positions[i * 3 + 1] < floorY_32) {
      positions[i * 3 + 1] = floorY_32;
      velocities[i] = -velocities[i] * bounciness_32;
    }
  }
  positionAttribute.needsUpdate = true;
}
