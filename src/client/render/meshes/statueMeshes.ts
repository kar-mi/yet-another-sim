import { Color3 } from "@babylonjs/core/Maths/math.color";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { Scene } from "@babylonjs/core/scene";
import type { StatueEntity } from "@model/types";

const STATUE_COLOR = new Color3(0.45, 0.5, 0.58);

export function createStatueMesh(scene: Scene, { id, pos, width, height, depth }: StatueEntity): Mesh {
  const mesh = CreateBox(`statue-${id}`, { width, height, depth }, scene);
  const mat = new StandardMaterial(`mat-statue-${id}`, scene);
  mat.diffuseColor = STATUE_COLOR;
  mat.emissiveColor = STATUE_COLOR.scale(0.25);
  mesh.material = mat;
  mesh.isPickable = false;
  mesh.position.set(pos.x, height / 2, pos.z);
  mesh.rotation.y = Math.atan2(pos.x, pos.z);
  return mesh;
}
