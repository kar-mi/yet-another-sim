import { expect, test } from "bun:test";
import { createWorld } from "../world";
import { selectOrbLayout, clockwiseTetherOrder } from "../entities/orbLayout";
import { baseRaid, byId, human, loadRaid, noMove, roster, runTicks } from "./helpers";
import type { BlackHoleEntity, BlackHoleOrb, World } from "@model/types";

const blackHole = {
  ref: "debug_black_hole_mitigation",
  duration: 0.5,
};

const blackHoleCombos: BlackHoleOrb[][] = [[
  { pos: { x: 0, z: 17 }, tether: true },
  { pos: { x: 17, z: 0 }, tether: true },
  { pos: { x: 0, z: -17 }, tether: true },
  { pos: { x: 5, z: 13 }, tether: false },
  { pos: { x: -7, z: 7 }, tether: false },
  { pos: { x: 7, z: 7 }, tether: false },
  { pos: { x: -13, z: 5 }, tether: false },
  { pos: { x: 13, z: -5 }, tether: false },
  { pos: { x: -7, z: -7 }, tether: false },
  { pos: { x: 6, z: -7 }, tether: false },
  { pos: { x: -6, z: -13 }, tether: false },
]];

function movePlayer(world: World, playerId: string, pos: { x: number; z: number }): World {
  return {
    ...world,
    players: world.players.map(player => player.id === playerId ? { ...player, pos } : player),
  };
}

test("hazard applies its debuff to players standing in explicit orbs", () => {
  const raid = loadRaid({
    ...baseRaid,
    players: roster({ m1: { spawn: [0, 0] }, m2: { spawn: [5, 0] } }),
    entities: [{ id: "black-hole", kind: "blackHole", orbs: [{ pos: [0, 0] }], radius: 1, duration: 2 }],
    events: [{ type: "hazard", id: "black-hole", t: 0, name: "Black Hole", entity: "black-hole", applyEffect: blackHole }],
  });

  const world = runTicks(createWorld(raid), noMove, 1);

  expect(human(world).effects.some(effect => effect.id === "black-hole-m1")).toBe(true);
  expect(byId(world, "m2").effects.some(effect => effect.id === "black-hole-m2")).toBe(false);
});

test("hazard waits for its arming time before applying its debuff", () => {
  const raid = loadRaid({
    ...baseRaid,
    players: roster({ m1: { spawn: [0, 0] } }),
    entities: [{ id: "black-hole", kind: "blackHole", orbs: [{ pos: [0, 0] }], radius: 1, duration: 4 }],
    events: [{ type: "hazard", id: "black-hole", t: 0, name: "Black Hole", entity: "black-hole", armingTime: 2, applyEffect: blackHole }],
  });

  const beforeArmed = runTicks(createWorld(raid), noMove, 121);
  expect(human(beforeArmed).effects.some(effect => effect.id === "black-hole-m1")).toBe(false);

  const armed = runTicks(beforeArmed, noMove, 1);
  expect(human(armed).effects.some(effect => effect.id === "black-hole-m1")).toBe(true);
});

test("hazard refreshes its debuff without stacking, then lets it decay after leaving", () => {
  const raid = loadRaid({
    ...baseRaid,
    players: roster({ m1: { spawn: [0, 0] } }),
    entities: [{ id: "black-hole", kind: "blackHole", orbs: [{ pos: [0, 0] }], radius: 1, duration: 3 }],
    events: [{ type: "hazard", id: "black-hole", t: 0, name: "Black Hole", entity: "black-hole", applyEffect: blackHole }],
  });

  const refreshed = runTicks(createWorld(raid), noMove, 60);
  const active = human(refreshed).effects.filter(effect => effect.id === "black-hole-m1");
  expect(active).toHaveLength(1);
  expect(active[0]!.appliedAt).toBeCloseTo(refreshed.time);

  const outside = movePlayer(refreshed, "m1", { x: 10, z: 0 });
  const decayed = runTicks(outside, noMove, 40);
  expect(human(decayed).effects.some(effect => effect.id === "black-hole-m1")).toBe(false);
});

test("hazard expires after its entity lifetime", () => {
  const raid = loadRaid({
    ...baseRaid,
    players: roster({ m1: { spawn: [5, 0] } }),
    entities: [{ id: "black-hole", kind: "blackHole", orbs: [{ pos: [0, 0] }], radius: 1, duration: 1 }],
    events: [{ type: "hazard", id: "black-hole", t: 0, name: "Black Hole", entity: "black-hole", applyEffect: blackHole }],
  });

  const armed = runTicks(createWorld(raid), noMove, 30);
  expect(armed.hazards).toHaveLength(1);
  expect(armed.pendingHazards).toHaveLength(0);

  const expired = runTicks(createWorld(raid), noMove, 80);
  expect(expired.hazards).toHaveLength(0);
});

test("blackHole entities seed eleven deterministic orbs", () => {
  const raid = loadRaid({
    ...baseRaid,
    entities: [{ id: "black-hole", kind: "blackHole", combos: blackHoleCombos, radius: 1, duration: 2 }],
  });

  const a = createWorld(raid, 123);
  const b = createWorld(raid, 123);

  expect((a.entities[0] as BlackHoleEntity).orbs).toHaveLength(11);
  expect(a.entities).toEqual(b.entities);
});

test("tether_source from a blackHole resolves to the order-th orb clockwise from the orderFrom boss", () => {
  const raid = loadRaid({
    ...baseRaid,
    bosses: [{ id: "kefka", pos: [0, 18], targetable: false }],
    entities: [{ id: "black-hole", kind: "blackHole", combos: blackHoleCombos, orderFrom: "kefka", radius: 1, duration: 2 }],
    events: [
      { type: "hazard", id: "black-hole", t: 0, name: "Black Hole", entity: "black-hole", applyEffect: blackHole },
      {
        type: "tether_source", id: "orb-tether", t: 0, name: "Orb Tether",
        from: { entity: "black-hole", order: 1 },
        finalizeAfter: 1, tetherKind: "debuff", buffName: "Unbecoming", applyEffect: { ref: "unbecoming" },
      },
    ],
  });

  const world = runTicks(createWorld(raid, 123), noMove, 1);
  const tethers = selectOrbLayout(blackHoleCombos, 123).orbs.filter(orb => orb.tether).map(orb => orb.pos);
  const expected = clockwiseTetherOrder(tethers, { x: 0, z: 18 })[1];
  expect(world.tetherSources.find(ts => ts.id === "orb-tether")!.pos).toEqual(expected);
});

test("schema requires exactly one of orbs or combos", () => {
  const entity = { id: "black-hole", kind: "blackHole", radius: 1, duration: 2 };
  expect(() => loadRaid({ ...baseRaid, entities: [entity] })).toThrow("exactly one of orbs or combos");
  expect(() => loadRaid({ ...baseRaid, entities: [{ ...entity, orbs: [{ pos: [0, 0] }], combos: blackHoleCombos }] })).toThrow("exactly one of orbs or combos");
});
