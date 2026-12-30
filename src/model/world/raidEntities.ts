import type { Vec2 } from "@shared/math";

export type CrystalElement = "wind" | "fire" | "water" | "earth";

export const TRIO_ELEMENTS = ["wind", "fire", "water"] as const satisfies readonly CrystalElement[];

export function trioCrystalId(element: (typeof TRIO_ELEMENTS)[number]): string {
  return `crystal-${element}`;
}

type EntityBase = { id: string; spawnAt: number; expireAt?: number };

export type CrystalEntity = EntityBase & { kind: "crystal"; element: CrystalElement; pos: Vec2 };
export type StatueEntity = EntityBase & { kind: "statue"; pos: Vec2; width: number; height: number; depth: number };
export type BlackHoleOrb = { pos: Vec2; tether: boolean };
export type BlackHoleEntity = EntityBase & {
  kind: "blackHole";
  expireAt: number;
  radius: number;
  orbs: BlackHoleOrb[];
  orderFrom?: string;
};

export type RaidEntity = CrystalEntity | StatueEntity | BlackHoleEntity;
export type RaidEntityKind = RaidEntity["kind"];
export type RaidEntityOf<K extends RaidEntityKind> = Extract<RaidEntity, { kind: K }>;

export type TetherOrbSlot = 0 | 1 | 2;
export type TetherOrbRef = { entity: string; order: TetherOrbSlot };
export type EntityRef = { entity: string; order?: TetherOrbSlot; index?: TetherOrbSlot };
