import type { TickContext } from "./context";
import { applyStatus, refreshStatus } from "@status";
import { statusServices } from "./statusServices";
import type { ActiveHazard, PendingHazard } from "@model/types";
import { length, sub } from "@shared/math";
import { requireEntity } from "../entities/lookup";

export function resolveHazards(ctx: TickContext): {
  hazards: ActiveHazard[];
  pendingHazards: PendingHazard[];
} {
  const { players, log, time } = ctx;
  const blackHole = (id: string) => requireEntity(ctx.world.entities, id, "blackHole");
  const pendingHazards: PendingHazard[] = [];
  const hazards: ActiveHazard[] = ctx.world.hazards
    .filter(hazard => blackHole(hazard.entity).expireAt > time)
    .map(hazard => ({ ...hazard }));

  for (const pending of ctx.world.pendingHazards) {
    if (pending.t <= time) {
      hazards.push({
        id: pending.id,
        name: pending.name,
        entity: pending.entity,
        spawnedAt: time,
        armingTime: pending.armingTime,
        applyEffect: pending.applyEffect,
      });
    } else {
      pendingHazards.push(pending);
    }
  }

  for (const hazard of hazards) {
    if (time < hazard.spawnedAt + hazard.armingTime) continue;

    const { orbs, radius } = blackHole(hazard.entity);
    for (const player of players) {
      if (!player.alive) continue;
      if (!orbs.some(orb => length(sub(player.pos, orb.pos)) <= radius)) continue;

      const id = `${hazard.id}-${player.id}`;
      if (!refreshStatus(player, id, time)) {
        applyStatus(player, hazard.applyEffect, id, statusServices(ctx));
        log.push({ t: time, mechanic: hazard.name, playerId: player.id, event: "hit" });
      }
    }
  }

  return { hazards, pendingHazards };
}
