import { clamp01 } from "@shared/math";
import type { ElementRing } from "./types";

export function elementRingRadius(ring: ElementRing, telegraphStart: number, resolveAt: number, time: number): number {
  const span = resolveAt - telegraphStart;
  const progress = span > 0 ? clamp01((time - telegraphStart) / span) : 1;
  return ring.radius * progress;
}
