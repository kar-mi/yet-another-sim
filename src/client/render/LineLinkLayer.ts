import { Color3 } from "@babylonjs/core/Maths/math.color";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import type { ActiveLineLink, Player } from "@model/types";
import { createLine, updateLine } from "@effects/babylon";

const LINE_COLOR = new Color3(0.25, 0.85, 1.0);
const LINE_RADIUS = 0.08;

export class LineLinkLayer {
  private lines = new Map<string, Mesh>();

  constructor(private scene: Scene) {}

  sync(lineLinks: ActiveLineLink[], players: Player[], time: number): void {
    const playerMap = new Map(players.map(p => [p.id, p]));
    const activeLineIds = new Set<string>();
    for (const link of lineLinks) {
      if (link.resolved || time >= link.linkUntil) continue;
      for (const playerId of link.targetPlayerIds) {
        if (playerMap.get(playerId)?.alive) activeLineIds.add(lineKey(link.id, playerId));
      }
    }

    for (const [id, line] of this.lines) {
      if (!activeLineIds.has(id)) { line.dispose(false, true); this.lines.delete(id); }
    }

    for (const link of lineLinks) {
      this.syncLines(link, playerMap, time);
    }
  }

  private syncLines(link: ActiveLineLink, playerMap: Map<string, Player>, time: number): void {
    if (link.resolved || time >= link.linkUntil) return;

    for (const playerId of link.targetPlayerIds) {
      const target = playerMap.get(playerId);
      if (!target?.alive) continue;

      const key = lineKey(link.id, playerId);
      const oldLine = this.lines.get(key);
      const points = [
        new Vector3(link.pos.x, 1.2, link.pos.z),
        new Vector3(target.pos.x, 1.2, target.pos.z),
      ];
      if (oldLine) {
        updateLine(oldLine, points);
      } else {
        this.lines.set(key, createLine(this.scene, `${key}-line`, points, LINE_COLOR, LINE_RADIUS));
      }
    }
  }

  dispose(): void {
    for (const line of this.lines.values()) line.dispose(false, true);
    this.lines.clear();
  }
}

function lineKey(linkId: string, playerId: string): string {
  return `${linkId}:${playerId}`;
}
