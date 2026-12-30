import type { Player, World } from "@model/types";
import { clamp01 } from "@shared/math";
import { createElement, el } from "../dom";
import { createEffectRenderState, syncEffectChips, type EffectRenderState } from "../effectChips";
import { orderedPartyPlayers, setWidth } from "../hudPresentation";

type PartyRow = {
  hpFill: HTMLDivElement;
  mpFill: HTMLDivElement;
  wrapEl: HTMLDivElement;
  rowEl: HTMLDivElement;
  statusDot: HTMLSpanElement;
  effectsEl: HTMLDivElement;
  effectState: EffectRenderState;
  camBtn?: HTMLButtonElement;
};

export class PartyList {
  readonly element = el("div", { id: "yas-party" });
  private readonly rows = new Map<string, PartyRow>();
  private spectatingId: string | null = null;

  constructor(
    private readonly localPlayerId: string | null,
    private readonly onSpectate: (id: string) => void,
  ) {}

  markSpectating(id: string | null): void {
    this.spectatingId = id;
    for (const [playerId, row] of this.rows) {
      row.camBtn?.classList.toggle("party-cam-active", playerId === id);
    }
  }

  sync(world: World): void {
    this.ensureRows(world.players);
    const localAlive = world.players.find(player => player.id === this.localPlayerId)?.alive ?? false;
    for (const player of world.players) {
      const row = this.rows.get(player.id);
      if (!row) continue;
      if (row.camBtn) row.camBtn.disabled = localAlive || !player.alive;
      setWidth(row.hpFill, `${clamp01(player.hp / player.maxHp) * 100}%`);
      setWidth(row.mpFill, `${clamp01(player.mp / player.maxMp) * 100}%`);
      row.rowEl.classList.toggle("yas-dead", !player.alive);
      row.statusDot.classList.toggle("is-joined", player.control === "human");
      row.statusDot.classList.toggle("is-bot", player.control === "bot");
      row.statusDot.title = player.control === "human" ? "Player joined" : "Bot slot";
      syncEffectChips(row.effectsEl, row.effectState, player, world.time, "party-effect");
    }
  }

  private ensureRows(players: Player[]): void {
    if (this.rows.size === players.length) return;
    for (const player of orderedPartyPlayers(players, this.localPlayerId)) {
      if (this.rows.has(player.id)) continue;
      const row = this.buildRow(player);
      this.element.appendChild(row.wrapEl);
      this.rows.set(player.id, row);
      row.camBtn?.classList.toggle("party-cam-active", player.id === this.spectatingId);
    }
  }

  private buildRow(player: Player): PartyRow {
    const isLocal = player.id === this.localPlayerId;
    const rowEl = createElement("div", "party-member");
    let camBtn: HTMLButtonElement | undefined;
    if (!isLocal) {
      camBtn = el("button", { className: "party-cam-btn", textContent: "📷", title: `Spectate ${player.role.toUpperCase()}` });
      camBtn.addEventListener("click", () => this.onSpectate(player.id));
      rowEl.append(camBtn);
    }

    const statusDot = el("span", { className: "party-status-dot", attrs: { "aria-hidden": "true" } });
    const hpFill = createElement("div", "party-hp-fill");
    hpFill.style.width = "100%";
    const mpFill = createElement("div", "party-mp-fill");
    mpFill.style.width = "100%";
    rowEl.append(
      el("div", { className: "party-name-row" }, [
        createElement("span", "party-name", player.id.toUpperCase() + (isLocal ? " (You)" : "")),
        statusDot,
      ]),
      el("div", { className: "party-hp-track" }, [hpFill]),
      el("div", { className: "party-mp-track" }, [mpFill]),
    );

    const effectsEl = createElement("div", "party-effects");
    const wrapEl = el("div", { className: "party-row" }, [rowEl, effectsEl]);
    return { hpFill, mpFill, wrapEl, rowEl, statusDot, effectsEl, effectState: createEffectRenderState(), camBtn };
  }
}
