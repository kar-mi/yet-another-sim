import type { BlackHoleEntity, EntityRef, RaidEntity, RaidEntityKind, RaidEntityOf, TetherOrbRef, TetherSource, World } from "@model/types";
import type { Vec2 } from "@shared/math";

export function requireEntity<K extends RaidEntityKind>(entities: readonly RaidEntity[], id: string, kind: K): RaidEntityOf<K> {
  const entity = entities.find(candidate => candidate.id === id);
  if (entity?.kind !== kind) throw new Error(`no ${kind} entity "${id}"`);
  return entity as RaidEntityOf<K>;
}

export function tetherOrbPositions(entity: BlackHoleEntity): Vec2[] {
  return entity.orbs.filter(orb => orb.tether).map(orb => orb.pos);
}

export function entityPosition(world: World, ref: EntityRef): Vec2 | undefined {
  if (ref.order !== undefined) return world.blackHoleTetherOrder?.[ref.entity]?.[ref.order];
  const entity = world.entities?.find(candidate => candidate.id === ref.entity);
  if (!entity) return undefined;
  if (entity.kind !== "blackHole") return entity.pos;
  return ref.index === undefined ? undefined : tetherOrbPositions(entity)[ref.index];
}

export function activeTetherAt(world: World, { entity, order }: TetherOrbRef): TetherSource | undefined {
  return world.tetherSources.find(tether =>
    !tether.finalized && tether.from?.entity === entity && tether.from.order === order);
}
