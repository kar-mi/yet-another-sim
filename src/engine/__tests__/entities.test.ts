import { expect, test } from "bun:test";
import type { CrystalEntity } from "@model/types";
import { entityPosition, requireEntity, tetherOrbPositions } from "../entities/lookup";
import { applyBotPatterns, loadBotPatterns } from "../schema/raidLoader";
import { createWorld } from "../world";
import { baseRaid, loadRaid } from "./helpers";

const spots = [[-14, 14], [14, 14], [14, -14], [-14, -14]] as const;
const applyEffect = { ref: "debug_black_hole_mitigation" };
const statue = { id: "statue", kind: "statue", pos: [0, 20], spawnAt: 2, duration: 4 };
const blackHole = { id: "bh", kind: "blackHole", spawnAt: 1, duration: 5, radius: 1, orbs: [{ pos: [3, 0], tether: false }, { pos: [0, 9], tether: true }] };
const line = { type: "line_link", id: "link", t: 2, name: "Link", resolveAfter: 4, hiddenDebuff: "line_linked" };
const load = (entities: unknown[], events: unknown[] = []) => loadRaid({ ...baseRaid, entities, events });

test("entities default to empty when omitted", () => {
  expect(createWorld(loadRaid(baseRaid)).entities).toEqual([]);
});

test("entities resolve in authored order with their lifetimes", () => {
  const world = createWorld(load([
    { id: "crystal-earth", kind: "crystal", element: "earth", pos: spots[3], spawnAt: 24 },
    blackHole,
    statue,
  ]));
  expect(world.entities).toEqual([
    { id: "crystal-earth", kind: "crystal", element: "earth", pos: { x: -14, z: -14 }, spawnAt: 24 },
    { id: "bh", kind: "blackHole", spawnAt: 1, expireAt: 6, radius: 1, orderFrom: undefined, orbs: [{ pos: { x: 3, z: 0 }, tether: false }, { pos: { x: 0, z: 9 }, tether: true }] },
    { id: "statue", kind: "statue", pos: { x: 0, z: 20 }, spawnAt: 2, expireAt: 6, width: 2.5, height: 4, depth: 1 },
  ]);
});

test("a crystal trio is deterministic and places wind opposite the empty slot", () => {
  const raid = load([{ id: "crystals", kind: "crystalTrio", spots }]);
  const crystals = createWorld(raid, 12345).entities as CrystalEntity[];
  expect(createWorld(raid, 12345).entities).toEqual(crystals);
  expect(crystals.map(crystal => crystal.id)).toEqual(["crystal-wind", "crystal-fire", "crystal-water"]);

  const slots = crystals.map(({ pos }) => spots.findIndex(([x, z]) => pos.x === x && pos.z === z));
  const empty = [0, 1, 2, 3].find(slot => !slots.includes(slot))!;
  expect(slots[0]).toBe((empty + 2) % 4);
  expect(() => load([{ id: "crystals", kind: "crystalTrio", spots: spots.slice(0, 3) }])).toThrow();
});

test("blackHole combos resolve to a deterministic orb layout, and exclude fixed orbs", () => {
  const { orbs, ...base } = blackHole;
  const combos = [orbs, [...orbs, { pos: [5, 5], tether: false }]];
  const raid = load([{ ...base, combos }]);
  const { entities } = createWorld(raid, 123);
  expect(createWorld(raid, 123).entities).toEqual(entities);
  expect(tetherOrbPositions(requireEntity(entities, "bh", "blackHole"))).toHaveLength(1);

  expect(() => load([base])).toThrow("exactly one of orbs or combos");
  expect(() => load([{ ...base, orbs, combos }])).toThrow("exactly one of orbs or combos");
});

test("entityPosition resolves point entities, tether orbs, and the locked tether order", () => {
  const world = { ...createWorld(load([statue, blackHole])), blackHoleTetherOrder: { bh: [{ x: 7, z: 7 }] } };
  expect(entityPosition(world, { entity: "statue" })).toEqual({ x: 0, z: 20 });
  expect(entityPosition(world, { entity: "bh", index: 0 })).toEqual({ x: 0, z: 9 });
  expect(entityPosition(world, { entity: "bh", order: 0 })).toEqual({ x: 7, z: 7 });
  expect(entityPosition(world, { entity: "bh" })).toBeUndefined();
  expect(entityPosition(world, { entity: "missing" })).toBeUndefined();
});

test("entity ids are unique after a trio expands", () => {
  expect(() => load([statue, statue])).toThrow("duplicate entity id");
  expect(() => load([
    { id: "crystals", kind: "crystalTrio", spots },
    { id: "crystal-fire", kind: "crystal", element: "fire", pos: [0, 0] },
  ])).toThrow("duplicate entity id");
});

test("events must reference a live entity of the right kind", () => {
  const hazard = { type: "hazard", id: "hz", t: 1, name: "Hazard", entity: "bh", applyEffect };
  expect(() => load([statue, blackHole], [hazard, { ...line, entity: "statue" }])).not.toThrow();
  expect(() => load([statue], [{ ...hazard, entity: "statue" }])).toThrow("must reference a blackHole entity");
  expect(() => load([], [{ ...line, entity: "missing" }])).toThrow("must reference a statue entity");
  expect(() => load([blackHole], [{ ...hazard, t: 0 }])).toThrow("outside the lifetime");
  expect(() => load([blackHole], [{ ...hazard, t: 6 }])).toThrow("outside the lifetime");
  expect(() => load([{ ...blackHole, orderFrom: "nobody" }])).toThrow("does not match any declared boss id");
  expect(() => load([blackHole], [{
    type: "tether_source", id: "ts", t: 1, name: "Tether", from: { entity: "bh", order: 0 }, finalizeAfter: 1, tetherKind: "debuff", buffName: "Unbecoming",
  }])).toThrow("needs orderFrom");
});

test("bot patterns may only reference declared entities", () => {
  const apply = (frame: unknown[]) => applyBotPatterns(load([statue, blackHole]), loadBotPatterns({
    players: {}, solvers: { generic: [{ when: { static: true }, frame, spot: { r: 0, z: 1 } }] },
  }));
  expect(() => apply([{ entity: "statue" }, { entity: "bh", index: 0 }])).not.toThrow();
  expect(() => apply([{ entity: "missing" }])).toThrow('unknown entity "missing"');
  expect(() => apply([{ entity: "bh" }])).toThrow("exactly one of order or index");
  expect(() => apply([{ entity: "statue", index: 0 }])).toThrow("only apply to a blackHole");
});

test("the replaced per-object syntax is rejected instead of ignored", () => {
  expect(() => loadRaid({ ...baseRaid, crystals: [{ element: "wind", pos: [0, 0] }] })).toThrow("crystals was replaced by entities");
  expect(() => load([], [{ ...line, pos: [0, 20], visual: { kind: "statue" } }])).toThrow();
  expect(() => load([], [{ type: "hazard", id: "hz", t: 0, name: "Hazard", spots: [[0, 0]], radius: 1, duration: 2, applyEffect }])).toThrow();
  expect(() => loadBotPatterns({ players: {}, solvers: { generic: [{ when: { static: true }, frame: [{ crystal: "wind" }], spot: { r: 0, z: 1 } }] } })).toThrow();
});
