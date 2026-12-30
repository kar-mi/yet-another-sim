import { createRaidPrefStore } from "./raidPrefStore";

function parseConstraints(value: unknown): Record<string, number> | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out: Record<string, number> = {};
  for (const [key, choice] of Object.entries(value)) {
    if (Number.isInteger(choice) && choice >= 0) out[key] = choice;
  }
  return out;
}

const store = createRaidPrefStore("yas_rng_constraints", parseConstraints);

export function loadRngConstraints(raidId: string): Record<string, number> {
  return store.load(raidId) ?? {};
}

export const saveRngConstraints = store.save;
export const clearRngConstraints = store.clear;
