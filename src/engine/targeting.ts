import type { Boss } from "@model/types";

export function nextTargetBossId(bosses: Boss[], currentId: string): string {
  const targetable = bosses.filter(boss => boss.hp > 0 && boss.targetable !== false);
  if (targetable.length === 0) return currentId;
  const current = targetable.findIndex(boss => boss.id === currentId);
  return targetable[(current + 1) % targetable.length]!.id;
}
