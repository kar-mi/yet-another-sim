import type { Boss } from "@model/types";
import { createElement, el } from "../dom";
import { castForBoss, castProgress, formatBossCastLabel, setText, setWidth, type CastCandidate } from "../hudPresentation";
import { DEBUG_ENABLED } from "./debug";

export class TargetCastBar {
  readonly element = el("div", { id: "yas-cast-bar" });
  private readonly nameEl = createElement("div", "yas-cast-name");
  private readonly fillEl = createElement("div", "yas-cast-fill");
  private readonly timerEl = createElement("div", "yas-cast-timer");

  constructor() {
    if (!DEBUG_ENABLED) this.timerEl.style.display = "none";
    this.element.append(this.nameEl, el("div", { className: "yas-cast-track" }, [this.fillEl]), this.timerEl);
  }

  sync(targetBossId: string | undefined, candidates: CastCandidate[], time: number): void {
    const cast = targetBossId ? castForBoss(targetBossId, candidates) : null;
    this.element.classList.toggle("is-active", cast !== null);
    if (!cast) return;
    this.nameEl.textContent = cast.name;
    this.fillEl.style.width = `${castProgress(cast, time) * 100}%`;
    if (DEBUG_ENABLED) this.timerEl.textContent = `${Math.max(0, cast.resolveAt - time).toFixed(1)}s`;
  }
}

type BossCastRow = { fillEl: HTMLDivElement; mechEl: HTMLSpanElement };

export class BossCastPanel {
  private readonly rows = new Map<string, BossCastRow>();
  private key = "";

  constructor(readonly element: HTMLElement) {}

  sync(bosses: Boss[], candidates: CastCandidate[], time: number): void {
    this.ensureRows(bosses.filter(boss => boss.showInBossList !== false));
    for (const [bossId, row] of this.rows) {
      const cast = castForBoss(bossId, candidates);
      setWidth(row.fillEl, cast ? `${castProgress(cast, time) * 100}%` : "0%");
      setText(row.mechEl, cast?.name ?? "");
    }
  }

  private ensureRows(bosses: Boss[]): void {
    const key = bosses.map(boss => boss.id).join(",");
    if (this.key === key) return;
    this.key = key;
    this.element.replaceChildren();
    this.rows.clear();
    for (const boss of bosses) {
      const fillEl = createElement("div", "yas-boss-cast-fill");
      const mechEl = createElement("span", "yas-boss-cast-mech");
      this.element.append(el("div", { className: "yas-boss-cast-row" }, [
        createElement("span", "yas-boss-cast-label", formatBossCastLabel(boss.id)),
        el("div", { className: "yas-boss-cast-track" }, [fillEl, mechEl]),
      ]));
      this.rows.set(boss.id, { fillEl, mechEl });
    }
  }
}
