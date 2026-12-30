import type { PlaybackState } from "@model/protocol";
import type { Player, World } from "@model/types";
import { createElement, el } from "../dom";
import { formatTime } from "../hudPresentation";

type PullState = "cleared" | "wiped" | "paused" | "stopped" | "running";

function pullState(worldStatus: World["status"], playback: PlaybackState): PullState {
  if (worldStatus !== "running") return worldStatus;
  if (playback === "paused") return "paused";
  return playback === "stopped" || playback === "done" ? "stopped" : "running";
}

export class PullStatus {
  readonly bannerEl = el("div", { id: "yas-status" });
  readonly timerEl = el("div", { id: "yas-timer" });
  private readonly timeEl = createElement("span", "yas-timer-val", "00:00");
  private readonly stateEl = createElement("span", "yas-timer-status", "RUNNING");
  private playback: PlaybackState = "playing";
  private worldStatus: World["status"] = "running";

  constructor() {
    this.timerEl.append(createElement("span", "yas-session-label", "TIMER"), this.timeEl, this.stateEl);
  }

  setPlaybackState(state: PlaybackState): void {
    this.playback = state;
    this.render();
  }

  sync(world: World): void {
    this.timeEl.textContent = formatTime(world.time);
    this.worldStatus = world.status;
    this.render();
  }

  dispose(): void {
    this.bannerEl.remove();
    this.timerEl.remove();
  }

  private render(): void {
    const state = pullState(this.worldStatus, this.playback);
    this.stateEl.textContent = state.toUpperCase();
    this.stateEl.className = `yas-timer-status yas-timer-${state}`;

    this.bannerEl.className = state === "running" ? "" : `yas-visible yas-${state}`;
    if (state === "running") return;
    if (state === "stopped") {
      const hint = this.playback === "done" ? "press restart to begin" : "press start to begin";
      this.bannerEl.replaceChildren(el("span", { textContent: "STOPPED" }), el("small", { textContent: hint }));
    } else {
      this.bannerEl.textContent = state.toUpperCase();
    }
  }
}

export class SpectateBanner {
  readonly element = el("div", { id: "yas-spectate" });
  private text = "";

  constructor(private readonly localPlayerId: string | null) {}

  sync(pov: Player | undefined): void {
    const text = pov && pov.id !== this.localPlayerId ? `SPECTATING ${pov.id.toUpperCase()}` : "";
    if (text === this.text) return;
    this.text = text;
    if (text) {
      const label = el("span", { textContent: text });
      this.element.replaceChildren(...(this.localPlayerId ? [createElement("span", "yas-spectate-dead", "DEAD"), label] : [label]));
    }
    this.element.className = text ? "yas-visible" : "";
  }
}
