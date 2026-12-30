import { expect, test } from "bun:test";
import type { BlackHoleOrb } from "@model/types";
import { rotate90, selectOrbLayout, clockwiseTetherOrder } from "../entities/orbLayout";

const combos: BlackHoleOrb[][] = [[
  { pos: { x: 0, z: 17 }, tether: true },
  { pos: { x: 17, z: 0 }, tether: true },
  { pos: { x: 0, z: -17 }, tether: true },
  { pos: { x: 5, z: 13 }, tether: false },
], [
  { pos: { x: 0, z: 17 }, tether: true },
  { pos: { x: 17, z: 0 }, tether: true },
  { pos: { x: 0, z: -17 }, tether: true },
  { pos: { x: -13, z: 5 }, tether: false },
]];

test("rotate90 maps relative-north cardinals clockwise", () => {
  expect(rotate90({ x: 0, z: 18 }, 1).x).toBeCloseTo(18);
  expect(rotate90({ x: 0, z: 18 }, 1).z).toBeCloseTo(0);
  expect(rotate90({ x: 18, z: 0 }, 1)).toEqual({ x: 0, z: -18 });
  expect(rotate90({ x: 0, z: -18 }, 1).x).toBeCloseTo(-18);
  expect(rotate90({ x: 0, z: -18 }, 1).z).toBeCloseTo(0);
  expect(rotate90({ x: -18, z: 0 }, 1)).toEqual({ x: 0, z: 18 });
});

test("selectOrbLayout is deterministic for a fixed seed", () => {
  expect(selectOrbLayout(combos, 12345)).toEqual(selectOrbLayout(combos, 12345));
  expect(selectOrbLayout(combos, 12345).orbs).toHaveLength(combos[0]!.length);
  expect(selectOrbLayout(combos, 12345).orbs.filter(orb => orb.tether)).toHaveLength(3);
});

const N = { x: 0, z: 17 };
const E = { x: 17, z: 0 };
const S = { x: 0, z: -17 };
const W = { x: -17, z: 0 };

test("clockwiseTetherOrder sweeps clockwise from the reference boss's bearing", () => {
  expect(clockwiseTetherOrder([S, E, N], { x: 0, z: 18 })).toEqual([N, E, S]);
  expect(clockwiseTetherOrder([S, E, N], { x: 18, z: 0 })).toEqual([E, S, N]);
  expect(clockwiseTetherOrder([E, S, W], { x: -13, z: -13 })).toEqual([W, E, S]);
});

test("clockwiseTetherOrder is a stable permutation of its input", () => {
  const orbs = [E, S, W];
  for (const from of [N, E, S, W, { x: 13, z: 13 }, { x: -13, z: 13 }]) {
    const ordered = clockwiseTetherOrder(orbs, from);
    expect(ordered).toHaveLength(3);
    expect(new Set(ordered)).toEqual(new Set(orbs));
  }
});
