import * as THREE from "three/webgpu";
import { Fn, If, instancedArray, instanceIndex, uniform } from "three/tsl";

type ParticleSceneParams = {
  renderer: THREE.WebGPURenderer;
  scene: THREE.Scene;
  n: number;
  spread: number;
  randomRange: (max: number) => number;
  gravity: number;
  floorY: number;
  bounciness: number;
};

export function createParticleScene_TSL({
  renderer,
  scene,
  n,
  spread,
  randomRange,
  gravity: param_gravity,
  floorY: param_floorY,
  bounciness: param_bounciness,
}: ParticleSceneParams) {
  const startPositions = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    startPositions[i * 3 + 0] = randomRange(spread);
    startPositions[i * 3 + 1] = randomRange(spread);
    startPositions[i * 3 + 2] = randomRange(spread);
  }

  const positions = instancedArray(startPositions, "vec3");
  const velocities = instancedArray(n, "float");

  const gravity = uniform(param_gravity);
  const floorY = uniform(param_floorY);
  const bounciness = uniform(param_bounciness);

  const updateCompute = Fn(() => {
    const position = positions.element(instanceIndex);
    const velocity = velocities.element(instanceIndex);

    velocity.addAssign(gravity);
    position.y.addAssign(velocity);

    If(position.y.lessThan(floorY), () => {
      position.y.assign(floorY);
      velocity.assign(velocity.negate().mul(bounciness));
    });
  })().compute(n);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(3), 3),
  );

  const material = new THREE.PointsMaterial({
    color: 0xffffff,
    size: 0.1,
    sizeAttenuation: true,
  });
  material.positionNode = positions.toAttribute();

  const points = new THREE.Points(geometry, material);
  points.count = n;
  scene.add(points);

  return () => renderer.compute(updateCompute);
}
