// Generates src/assets/models/house.glb, the model of the mixed scene (S5).
// Procedural, so it is reproducible and has no license questions:
//   bun scripts/generate-house-glb.ts
//
// A small house with a tree: 6 meshes (one per material, parts with the same
// material merged), PBR materials, normals and UVs. Typical for an exported
// glTF asset: several primitives and materials per model.
import * as THREE from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// GLTFExporter uses the browser FileReader to turn Blobs into ArrayBuffers.
class FileReaderShim {
  result: ArrayBuffer | string | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((buffer) => {
      this.result = buffer;
      this.onloadend?.();
    });
  }
}
(globalThis as Record<string, unknown>).FileReader = FileReaderShim;

function part(
  geometry: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  rotationY = 0,
) {
  geometry.rotateY(rotationY);
  geometry.translate(x, y, z);
  return geometry;
}

function material(
  name: string,
  color: number,
  roughness: number,
  metalness = 0,
) {
  return new THREE.MeshStandardMaterial({ name, color, roughness, metalness });
}

const parts: [string, THREE.BufferGeometry[], THREE.MeshStandardMaterial][] = [
  [
    "Walls",
    [part(new THREE.BoxGeometry(2, 1.6, 2), 0, 0.8, 0)],
    material("Plaster", 0xd9c7a8, 0.9),
  ],
  [
    "Roof",
    [part(new THREE.ConeGeometry(1.6, 1, 4), 0, 2.1, 0, Math.PI / 4)],
    material("RoofTiles", 0x8c3b2e, 0.7),
  ],
  [
    "Chimney",
    [part(new THREE.BoxGeometry(0.3, 0.8, 0.3), 0.55, 2.2, -0.35)],
    material("Brick", 0x7a4a3a, 0.95),
  ],
  [
    "Wood",
    [
      part(new THREE.BoxGeometry(0.5, 0.9, 0.06), 0, 0.45, 1.01),
      part(new THREE.CylinderGeometry(0.12, 0.16, 1.2, 8), 2.2, 0.6, 0.8),
    ],
    material("Wood", 0x5a3a22, 0.8),
  ],
  [
    "Windows",
    [
      part(new THREE.BoxGeometry(0.45, 0.45, 0.06), -0.6, 1.05, 1.01),
      part(new THREE.BoxGeometry(0.45, 0.45, 0.06), 0.6, 1.05, 1.01),
      part(new THREE.BoxGeometry(0.45, 0.45, 0.06), 1.01, 1.05, 0, Math.PI / 2),
      part(
        new THREE.BoxGeometry(0.45, 0.45, 0.06),
        -1.01,
        1.05,
        0,
        Math.PI / 2,
      ),
    ],
    material("Glass", 0x9cc7e0, 0.15, 0.3),
  ],
  [
    "Foliage",
    [part(new THREE.IcosahedronGeometry(0.7, 1), 2.2, 1.6, 0.8)],
    material("Leaves", 0x3f7d3a, 0.85),
  ],
];

const house = new THREE.Group();
house.name = "House";
for (const [name, geometries, mat] of parts) {
  const geometry =
    geometries.length === 1 ? geometries[0] : mergeGeometries(geometries);
  if (!geometry) throw new Error(`Could not merge ${name}`);
  const mesh = new THREE.Mesh(geometry, mat);
  mesh.name = name;
  house.add(mesh);
}

const glb = (await new GLTFExporter().parseAsync(house, {
  binary: true,
})) as ArrayBuffer;
const out = new URL("../src/assets/models/house.glb", import.meta.url);
await Bun.write(out, glb);
console.log(`${out.pathname}: ${glb.byteLength} bytes, ${parts.length} meshes`);
