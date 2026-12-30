import type { TickContext } from "./context";
import type { ActiveLimitCut, PendingLimitCut } from "@model/types";
import { applyStatus, overrideStatus } from "@status";
import { statusServices } from "./statusServices";
import { shuffled } from "./helpers";

export function resolveLimitCuts(ctx: TickContext): { remaining: PendingLimitCut[]; limitCuts: ActiveLimitCut[] } {
  const { players, log, time, randInt } = ctx;
  const remaining: PendingLimitCut[] = [];
  const limitCuts: ActiveLimitCut[] = ctx.world.limitCuts.slice();
  for (const plc of ctx.world.pendingLimitCuts) {
    if (plc.t > time) { remaining.push(plc); continue; }
    let pool = players.filter(p => p.alive);
    if (plc.players) {
      const ids = new Set(plc.players);
      pool = pool.filter(p => ids.has(p.id));
    } else if (plc.role) {
      pool = pool.filter(p => p.role === plc.role);
    }
    const order = shuffled(pool, randInt);
    for (let i = 0; i < order.length; i++) {
      const target = order[i];
      applyStatus(target, overrideStatus(plc.effect, { markerIcon: `limit${i + 1}_head.png` }), `${plc.id}-${target.id}-lc`, statusServices(ctx), { limitCutNumber: i + 1 });
      log.push({ t: time, mechanic: plc.name, playerId: target.id, event: "hit" });
    }
    limitCuts.push({ id: plc.id, appliedAt: time, duration: plc.effect.duration, north: plc.rotation.north, clockwise: plc.rotation.clockwise });
  }
  return { remaining, limitCuts };
}
