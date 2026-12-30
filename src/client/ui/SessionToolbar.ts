function button(id: string): HTMLElement {
  return document.getElementById(id)!;
}

export interface SessionToolbarActions {
  onHome: () => void;
  onOpenReplays: () => void;
  onExitReplay: () => void;
}

export class SessionToolbar {
  private readonly home = button("home-btn");
  private readonly replays = button("replay-btn");
  private readonly exitReplay = button("replay-exit-btn");
  private readonly listeners = new AbortController();

  constructor(actions: SessionToolbarActions) {
    const { signal } = this.listeners;
    this.home.addEventListener("click", actions.onHome, { signal });
    this.replays.addEventListener("click", actions.onOpenReplays, { signal });
    this.exitReplay.addEventListener("click", actions.onExitReplay, { signal });
  }

  sync(isHost: boolean, inReplay: boolean): void {
    this.home.style.display = "block";
    this.replays.style.display = isHost ? "block" : "none";
    this.exitReplay.style.display = inReplay && isHost ? "block" : "none";
  }

  dispose(): void {
    this.listeners.abort();
    for (const element of [this.home, this.replays, this.exitReplay]) element.style.display = "none";
  }
}
