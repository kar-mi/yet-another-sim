import type { Frame } from "@model/protocol";
import type { ReplaySummary } from "@model/replay";
import type { World } from "@model/types";
import { replayRepository, ReplayRepositoryError } from "../replayRepository";
import { createElement, el } from "./dom";

export interface LoadedReplay {
  pull: number;
  raidId: string;
  world: World;
  frames: Frame[];
}

export function replayMatches(replay: ReplaySummary, query: string): boolean {
  if (query === "") return true;
  return `pull ${replay.pull}`.includes(query)
    || replay.raidId.toLowerCase().includes(query)
    || `${Math.round(replay.ticks / 60)}s`.includes(query);
}

export class ReplayBrowser {
  private readonly search = el("input", {
    className: "yas-raid-search",
    type: "search",
    placeholder: "Search replays...",
    ariaLabel: "Search replays",
  });
  private readonly list = createElement("div", "yas-raid-raid-list");
  private readonly modal: HTMLElement;
  private replays: ReplaySummary[] | null = null;
  private isOpen = false;
  private generation = 0;

  constructor(
    private readonly sessionId: string,
    private readonly onWatch: (replay: LoadedReplay) => void,
  ) {
    const backBtn = createElement("button", "yas-menu-start", "BACK TO SIMULATOR");
    backBtn.type = "button";
    this.modal = el("div", { id: "yas-replay-modal" }, [
      el("div", { className: "yas-raid-modal-panel" }, [
        el("div", { className: "yas-raid-modal-header" }, [
          createElement("div", "yas-menu-subtitle", "SESSION RECORDINGS"),
          this.search,
        ]),
        this.list,
        el("div", { className: "yas-replay-modal-footer" }, [backBtn]),
      ]),
    ]);
    this.modal.style.display = "none";
    document.body.appendChild(this.modal);

    document.addEventListener("keydown", this.onKeydown);
    this.search.addEventListener("input", () => this.render());
    backBtn.addEventListener("click", () => this.close());
    this.modal.addEventListener("click", event => { if (event.target === this.modal) this.close(); });
  }

  open(): void {
    if (this.isOpen) return;
    this.isOpen = true;
    this.generation += 1;
    this.search.value = "";
    this.modal.style.display = "flex";
    void this.refresh();
    this.search.focus();
  }

  dispose(): void {
    this.generation += 1;
    document.removeEventListener("keydown", this.onKeydown);
    this.modal.remove();
  }

  private close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.generation += 1;
    this.modal.style.display = "none";
  }

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.close();
  };

  private showMessage(text: string, retry: boolean): void {
    this.list.replaceChildren(createElement("div", "yas-raid-empty", text));
    if (!retry) return;
    const retryBtn = createElement("button", "yas-menu-start", "RETRY");
    retryBtn.type = "button";
    retryBtn.addEventListener("click", () => { void this.refresh(); });
    this.list.appendChild(retryBtn);
  }

  private async watch(replay: ReplaySummary, row: HTMLButtonElement): Promise<void> {
    const token = this.generation;
    row.disabled = true;
    try {
      const loaded = await replayRepository.load(this.sessionId, replay.pull);
      if (token !== this.generation) return;
      this.close();
      this.onWatch({ pull: replay.pull, raidId: loaded.raidId, world: loaded.world, frames: loaded.frames });
    } catch (error) {
      if (token !== this.generation) return;
      row.disabled = false;
      this.showMessage(error instanceof ReplayRepositoryError && error.code === "unsupported_format"
        ? "This replay was recorded by an incompatible version"
        : "Failed to load replay", true);
    }
  }

  private render(): void {
    if (this.replays === null) return;
    if (this.replays.length === 0) {
      this.showMessage("No recordings yet — stop a pull to save one", false);
      return;
    }
    const query = this.search.value.trim().toLowerCase();
    const matches = this.replays.filter(replay => replayMatches(replay, query));
    this.list.replaceChildren();
    if (matches.length === 0) {
      this.list.appendChild(createElement("div", "yas-raid-empty", "No replays match"));
      return;
    }
    for (const replay of matches) {
      const row = createElement("button", "yas-raid-raid-option");
      row.type = "button";
      row.disabled = !replay.supported;
      row.append(
        createElement("span", "yas-raid-raid-name", `Pull ${replay.pull}`),
        createElement("span", "yas-raid-raid-cat", replay.supported
          ? `${replay.raidId} - ${Math.round(replay.ticks / 60)}s`
          : "INCOMPATIBLE REPLAY"),
      );
      row.addEventListener("click", () => { void this.watch(replay, row); });
      this.list.appendChild(row);
    }
  }

  private async refresh(): Promise<void> {
    const token = this.generation;
    this.replays = null;
    this.showMessage("Loading replays...", false);
    try {
      const loaded = await replayRepository.list(this.sessionId);
      if (token !== this.generation) return;
      this.replays = loaded;
      this.render();
    } catch (error) {
      if (token !== this.generation) return;
      this.showMessage(`Failed to load replays: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
  }
}
