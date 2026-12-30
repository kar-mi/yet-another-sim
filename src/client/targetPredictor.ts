import type { Boss } from "@model/types";
import { nextTargetBossId } from "../engine/targeting";

const PENDING_SWAP_TIMEOUT_MS = 1000;

export class TargetPredictor {
  private pendingSwaps: number[] = [];

  reset(): void {
    this.pendingSwaps.length = 0;
  }

  swapSent(now: number): void {
    this.pendingSwaps.push(now);
  }

  swapApplied(): void {
    this.pendingSwaps.shift();
  }

  predict(bosses: Boss[], authoritativeId: string, now: number): string {
    this.pendingSwaps = this.pendingSwaps.filter(sentAt => now - sentAt < PENDING_SWAP_TIMEOUT_MS);
    return this.pendingSwaps.reduce(id => nextTargetBossId(bosses, id), authoritativeId);
  }
}
