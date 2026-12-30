import type { Intent } from "@model/types";
import { mergePendingIntent } from "./sessionRaid";

const IDLE_INTENT: Intent = { move: { x: 0, z: 0 } };

export class PendingIntents {
  private readonly latest = new Map<string, Intent>();

  merge(playerId: string, intent: Intent): void {
    this.latest.set(playerId, mergePendingIntent(this.latest.get(playerId), intent));
  }

  take(playerId: string): Intent {
    const intent = this.latest.get(playerId) ?? IDLE_INTENT;
    this.latest.set(playerId, { move: intent.move, facing: intent.facing });
    return intent;
  }

  drop(playerId: string): void {
    this.latest.delete(playerId);
  }

  clear(): void {
    this.latest.clear();
  }
}
