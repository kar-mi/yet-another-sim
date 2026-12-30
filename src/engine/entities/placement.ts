import type { CrystalElement, CrystalEntity, RaidEntity } from "@model/types";
import { randomInt } from "@shared/rng";
import { toVec2 } from "../schema/eventTransforms";
import type { RaidDef } from "../schema/raidSchema";
import { selectOrbLayout } from "./orbLayout";

type EntityDefs = RaidDef["entities"];
type Constraints = Readonly<Record<string, number>>;
type Placement = { placed: Map<string, RaidEntity[]>; rngState: number };

function lifetime(def: { spawnAt: number; duration?: number }): { spawnAt: number; expireAt?: number } {
  return def.duration === undefined
    ? { spawnAt: def.spawnAt }
    : { spawnAt: def.spawnAt, expireAt: def.spawnAt + def.duration };
}

export function placeCrystals(
  defs: EntityDefs,
  rngState: number,
  decisions: Record<string, number>,
  constraints: Constraints = {},
): Placement {
  const placed: Placement["placed"] = new Map();
  let nextState = rngState;
  let trioIndex = 0;
  for (const def of defs) {
    if (def.kind !== "crystalTrio") continue;
    const emptyKey = `crystals-${trioIndex}-empty`;
    const swapKey = `crystals-${trioIndex}-swap`;
    trioIndex++;

    const emptyRoll = randomInt(nextState, 4);
    const swapRoll = randomInt(emptyRoll.state, 2);
    nextState = swapRoll.state;
    const emptyIndex = constraints[emptyKey] ?? emptyRoll.value;
    const swap = constraints[swapKey] ?? swapRoll.value;
    decisions[emptyKey] = emptyIndex;
    decisions[swapKey] = swap;

    const windIndex = (emptyIndex + 2) % 4;
    const remaining = [0, 1, 2, 3].filter(i => i !== emptyIndex && i !== windIndex);
    const [fireIndex, waterIndex] = swap === 0 ? remaining : [remaining[1]!, remaining[0]!];
    const crystal = (element: CrystalElement, spot: number): CrystalEntity => ({
      id: `crystal-${element}`, kind: "crystal", element, pos: toVec2(def.spots[spot]!), ...lifetime(def),
    });
    placed.set(def.id, [crystal("wind", windIndex), crystal("fire", fireIndex!), crystal("water", waterIndex!)]);
  }
  return { placed, rngState: nextState };
}

export function placeBlackHoles(
  defs: EntityDefs,
  rngState: number,
  decisions: Record<string, number>,
  constraints: Constraints = {},
): Placement {
  const placed: Placement["placed"] = new Map();
  let nextState = rngState;
  for (const def of defs) {
    if (def.kind !== "blackHole") continue;
    const toOrbs = (orbs: NonNullable<typeof def.orbs>) => orbs.map(orb => ({ pos: toVec2(orb.pos), tether: orb.tether }));
    let orbs = toOrbs(def.orbs ?? []);
    if (def.combos) {
      const comboKey = `black-hole-${def.id}-combo`;
      const rotationKey = `black-hole-${def.id}-rotation`;
      const layout = selectOrbLayout(def.combos.map(toOrbs), nextState, constraints[comboKey], constraints[rotationKey]);
      decisions[comboKey] = layout.combo;
      decisions[rotationKey] = layout.rotation;
      nextState = layout.rngState;
      orbs = layout.orbs;
    }
    placed.set(def.id, [{
      id: def.id, kind: "blackHole", spawnAt: def.spawnAt, expireAt: def.spawnAt + def.duration,
      radius: def.radius, orbs, orderFrom: def.orderFrom,
    }]);
  }
  return { placed, rngState: nextState };
}

export function assembleEntities(defs: EntityDefs, ...placements: Placement["placed"][]): RaidEntity[] {
  return defs.flatMap((def): RaidEntity[] => {
    switch (def.kind) {
      case "crystal":
        return [{ id: def.id, kind: "crystal", element: def.element, pos: toVec2(def.pos), ...lifetime(def) }];
      case "statue":
        return [{ id: def.id, kind: "statue", pos: toVec2(def.pos), width: def.width, height: def.height, depth: def.depth, ...lifetime(def) }];
      default:
        return placements.flatMap(placed => placed.get(def.id) ?? []);
    }
  });
}
