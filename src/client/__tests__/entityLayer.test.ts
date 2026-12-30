import { expect, test } from "bun:test";
import type { RaidEntity } from "@model/types";
import { entityOpacity } from "../render/EntityLayer";

const statue: RaidEntity = { id: "s", kind: "statue", pos: { x: 0, z: 0 }, spawnAt: 2, expireAt: 6, width: 1, height: 1, depth: 1 };
const blackHole: RaidEntity = { id: "b", kind: "blackHole", orbs: [], radius: 1, spawnAt: 2, expireAt: 6 };
const crystal: RaidEntity = { id: "c", kind: "crystal", element: "wind", pos: { x: 0, z: 0 }, spawnAt: 2 };

test("entities are visible only within their lifetime", () => {
  for (const entity of [statue, blackHole, crystal]) {
    expect(entityOpacity(entity, 1.9)).toBe(0);
    expect(entityOpacity(entity, 2)).toBe(1);
  }
  expect(entityOpacity(blackHole, 6)).toBe(0);
  expect(entityOpacity(crystal, 999)).toBe(1);
});

test("statues fade out after they expire", () => {
  expect(entityOpacity(statue, 6.35)).toBeCloseTo(0.5);
  expect(entityOpacity(statue, 7)).toBe(0);
});
