import { z } from "zod";
import { TRIO_ELEMENTS, trioCrystalId, type EntityRef, type RaidEntityKind } from "@model/types";
import type { BotSolversSchema } from "./raidSchemaBotSolvers";
import { EventIdSchema, Vec2Schema } from "./raidSchemaPrimitives";

const CrystalSchema = z.strictObject({
  id: EventIdSchema,
  kind: z.literal("crystal"),
  element: z.enum(["wind", "fire", "water", "earth"]),
  pos: Vec2Schema,
  spawnAt: z.number().nonnegative().default(0),
  duration: z.number().positive().optional(),
});

const CrystalTrioSchema = z.strictObject({
  id: EventIdSchema,
  kind: z.literal("crystalTrio"),
  spots: z.array(Vec2Schema).length(4),
  spawnAt: z.number().nonnegative().default(0),
  duration: z.number().positive().optional(),
});

const StatueSchema = z.strictObject({
  id: EventIdSchema,
  kind: z.literal("statue"),
  pos: Vec2Schema,
  spawnAt: z.number().nonnegative().default(0),
  duration: z.number().positive().optional(),
  width: z.number().positive().default(2.5),
  height: z.number().positive().default(4),
  depth: z.number().positive().default(1),
});

const OrbsSchema = z.array(z.strictObject({ pos: Vec2Schema, tether: z.boolean().default(false) })).min(1);

const BlackHoleSchema = z.strictObject({
  id: EventIdSchema,
  kind: z.literal("blackHole"),
  spawnAt: z.number().nonnegative().default(0),
  duration: z.number().positive(),
  radius: z.number().positive(),
  orbs: OrbsSchema.optional(),
  combos: z.array(OrbsSchema).min(1).optional(),
  orderFrom: EventIdSchema.optional(),
}).superRefine((entity, ctx) => {
  if ((entity.orbs === undefined) === (entity.combos === undefined)) {
    ctx.addIssue({ code: "custom", path: ["orbs"], message: "blackHole must specify exactly one of orbs or combos" });
  }
});

export const EntitiesSchema = z.array(
  z.discriminatedUnion("kind", [CrystalSchema, CrystalTrioSchema, StatueSchema, BlackHoleSchema]),
).default([]);

export type EntityDefs = z.infer<typeof EntitiesSchema>;
type EntityInfo = { kind: RaidEntityKind; spawnAt: number; expireAt: number; ordered: boolean };
export type EntityIssue = { path: (string | number)[]; message: string };

export function indexEntities(defs: EntityDefs): { byId: Map<string, EntityInfo>; issues: EntityIssue[] } {
  const byId = new Map<string, EntityInfo>();
  const issues: EntityIssue[] = [];
  defs.forEach((def, i) => {
    const ids = def.kind === "crystalTrio" ? TRIO_ELEMENTS.map(trioCrystalId) : [def.id];
    for (const id of ids) {
      if (byId.has(id)) issues.push({ path: ["entities", i, "id"], message: `duplicate entity id "${id}"` });
      byId.set(id, {
        kind: def.kind === "crystalTrio" ? "crystal" : def.kind,
        spawnAt: def.spawnAt,
        expireAt: def.spawnAt + (def.duration ?? Infinity),
        ordered: def.kind === "blackHole" && def.orderFrom !== undefined,
      });
    }
  });
  return { byId, issues };
}

export function entityRefProblem(byId: Map<string, EntityInfo>, ref: EntityRef): string | undefined {
  const entity = byId.get(ref.entity);
  if (!entity) return `references unknown entity "${ref.entity}"`;
  if (entity.kind !== "blackHole") {
    return ref.order === undefined && ref.index === undefined ? undefined : `entity "${ref.entity}" is a ${entity.kind}; order / index only apply to a blackHole`;
  }
  if ((ref.order === undefined) === (ref.index === undefined)) return `blackHole entity "${ref.entity}" needs exactly one of order or index`;
  if (ref.order !== undefined && !entity.ordered) return `blackHole entity "${ref.entity}" needs orderFrom to resolve tether order`;
  return undefined;
}

export function solverEntityIssues(solvers: z.infer<typeof BotSolversSchema>, defs: EntityDefs): EntityIssue[] {
  const { byId } = indexEntities(defs);
  return (solvers?.generic ?? []).flatMap((rule, i) => {
    const refs: [(string | number)[], unknown][] = [
      ...(Array.isArray(rule.frame) ? rule.frame.map((ref, j): [(string | number)[], unknown] => [["frame", j], ref]) : []),
      [["nearestEdge", "from"], rule.nearestEdge?.from],
      [["nearestEdge", "avoid"], rule.nearestEdge?.avoid],
      [["tetherMidpoint"], rule.tetherMidpoint],
    ];
    return refs.flatMap(([path, ref]) => {
      if (typeof ref !== "object" || ref === null || !("entity" in ref)) return [];
      const problem = entityRefProblem(byId, ref as EntityRef);
      return problem ? [{ path: ["generic", i, ...path], message: `solver ${path.join(".")} ${problem}` }] : [];
    });
  });
}
