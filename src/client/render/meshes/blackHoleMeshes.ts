import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { BlackHoleEntity } from "@model/types";

export function createBlackHoleMeshes(scene: Scene, { id, orbs, radius }: BlackHoleEntity): Mesh[] {
  const mat = new StandardMaterial(`black-hole-mat-${id}`, scene);
  mat.diffuseColor = new Color3(0.01, 0.04, 0.12);
  mat.emissiveColor = new Color3(0.02, 0.18, 0.55);
  mat.specularColor = new Color3(0, 0, 0);
  mat.alpha = 0.85;

  return orbs.map(({ pos }, i) => {
    const sphere = CreateSphere(`black-hole-${id}-${i}`, { diameter: radius * 2, segments: 32 }, scene);
    sphere.position.set(pos.x, radius, pos.z);
    sphere.isPickable = false;
    sphere.material = mat;
    return sphere;
  });
}
