import type { ReplayView, ServerMessage } from "@model/protocol";
import { TICK_RATE } from "@shared/constants";

export class SharedReplay {
  private view: ReplayView | null = null;
  private setAt = 0;

  constructor(private readonly now: () => number) {}

  opens(view: ReplayView | null): boolean {
    return view !== null && view.pull !== this.view?.pull;
  }

  set(view: ReplayView | null): void {
    this.view = view;
    this.setAt = this.now();
  }

  clear(): { changed: boolean } {
    const changed = this.view !== null;
    this.view = null;
    return { changed };
  }

  message(): ServerMessage {
    if (!this.view) return { type: "replay", view: null };
    const { pull, playing, tick } = this.view;
    const elapsed = playing ? Math.floor((this.now() - this.setAt) * TICK_RATE / 1000) : 0;
    return { type: "replay", view: { pull, playing, tick: tick + elapsed } };
  }
}
