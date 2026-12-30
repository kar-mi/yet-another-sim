import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { RaidEntity, RaidEntityKind, RaidEntityOf } from "@model/types";
import { KeyedMeshLayer } from "./KeyedMeshLayer";
import { createBlackHoleMeshes } from "./meshes/blackHoleMeshes";
import { createCrystalMesh } from "./meshes/crystalMeshes";
import { createStatueMesh } from "./meshes/statueMeshes";

type EntityVisual<E> = { create(scene: Scene, entity: E): Mesh[]; fadeOut: number };

const ENTITY_VISUALS: { [K in RaidEntityKind]: EntityVisual<RaidEntityOf<K>> } = {
  crystal: { create: (scene, entity) => [createCrystalMesh(scene, entity)], fadeOut: 0 },
  statue: { create: (scene, entity) => [createStatueMesh(scene, entity)], fadeOut: 0.7 },
  blackHole: { create: createBlackHoleMeshes, fadeOut: 0 },
};

function visualOf(entity: RaidEntity): EntityVisual<RaidEntity> {
  return ENTITY_VISUALS[entity.kind] as EntityVisual<RaidEntity>;
}

export function entityOpacity(entity: RaidEntity, time: number): number {
  if (time < entity.spawnAt) return 0;
  if (entity.expireAt === undefined || time < entity.expireAt) return 1;
  const { fadeOut } = visualOf(entity);
  return fadeOut > 0 ? Math.max(0, 1 - (time - entity.expireAt) / fadeOut) : 0;
}

export class EntityLayer {
  private meshes: KeyedMeshLayer<RaidEntity, { all: Mesh[] }>;
  private key = "";

  constructor(scene: Scene) {
    this.meshes = new KeyedMeshLayer(scene, (scene, entity) => ({ all: visualOf(entity).create(scene, entity) }));
  }

  sync(entities: RaidEntity[], time: number, key: string): void {
    if (key !== this.key) {
      this.key = key;
      this.meshes.dispose();
    }
    this.meshes.sync(entities.filter(entity => entityOpacity(entity, time) > 0), (handle, entity) => {
      const opacity = entityOpacity(entity, time);
      for (const mesh of handle.all) mesh.visibility = opacity;
    });
  }

  dispose(): void {
    this.meshes.dispose();
  }
}
