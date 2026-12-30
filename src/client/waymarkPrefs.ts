import { isWaymarkPresetId } from "@model/waymarkPresets";
import { createRaidPrefStore } from "./raidPrefStore";

const store = createRaidPrefStore("yas_waymark_preset", value =>
  typeof value === "string" && isWaymarkPresetId(value) ? value : undefined);

export function loadWaymarkPreset(raidId: string): string | null {
  return store.load(raidId) ?? null;
}

export const saveWaymarkPreset = store.save;
export const clearWaymarkPreset = store.clear;
