import type { Player } from "@model/types";
import { clamp01 } from "@shared/math";
import { remainingTime, requireStatus } from "@status";
import type { InputController } from "../../input";
import { STATUS_ICON_ROOT } from "../../staticBase";
import { createElement, el } from "../dom";
import { createEffectRenderState, syncEffectChips } from "../effectChips";
import { setText, setWidth } from "../hudPresentation";

export class BuffBar {
  private readonly chips = ["sprint", "arms_length"].map(ref => {
    const { name, icon } = requireStatus(ref);
    const timerEl = createElement("span", "yas-buff-timer");
    const chipEl = el("span", { className: "yas-buff", title: name, hidden: true }, [
      el("img", { className: "yas-buff-icon", src: `${STATUS_ICON_ROOT}/${icon}`, alt: name }),
      timerEl,
    ]);
    return { ref, chipEl, timerEl };
  });

  constructor(readonly element: HTMLElement) {
    element.append(...this.chips.map(chip => chip.chipEl));
  }

  sync(player: Player, time: number): void {
    for (const { ref, chipEl, timerEl } of this.chips) {
      const seconds = remainingTime(player, ref, time);
      chipEl.hidden = seconds <= 0;
      setText(timerEl, `${Math.ceil(seconds)}s`);
    }
  }
}

export class DebuffTracker {
  private readonly state = createEffectRenderState();

  constructor(readonly element: HTMLElement) {}

  sync(player: Player, time: number): void {
    syncEffectChips(this.element, this.state, player, time, "yas-debuff", "debuff");
  }
}

export type SelfToggleInput = Pick<InputController, "toggleInvincibility" | "toggleCooldowns">;

export class ResourcePanel {
  private readonly hpFill: HTMLElement;
  private readonly mpFill: HTMLElement;
  private readonly hpVal: HTMLElement;
  private readonly mpVal: HTMLElement;
  private readonly cooldownsBtn: HTMLButtonElement;
  private readonly invulnBtn: HTMLButtonElement;

  constructor(readonly element: HTMLElement, input: SelfToggleInput) {
    this.hpFill = element.querySelector<HTMLElement>(".yas-hp-fill")!;
    this.mpFill = element.querySelector<HTMLElement>(".yas-mp-fill")!;
    this.hpVal = element.querySelector<HTMLElement>("[data-hp-val]")!;
    this.mpVal = element.querySelector<HTMLElement>("[data-mp-val]")!;
    this.cooldownsBtn = element.querySelector<HTMLButtonElement>(".yas-cooldowns-btn")!;
    this.invulnBtn = element.querySelector<HTMLButtonElement>(".yas-invuln-btn")!;
    this.cooldownsBtn.addEventListener("click", () => { this.cooldownsBtn.blur(); input.toggleCooldowns(); });
    this.invulnBtn.addEventListener("click", () => { this.invulnBtn.blur(); input.toggleInvincibility(); });
  }

  sync(player: Player | undefined): void {
    const cooldownsDisabled = !!player?.cooldownsDisabled;
    this.cooldownsBtn.classList.toggle("is-active", cooldownsDisabled);
    this.cooldownsBtn.setAttribute("aria-pressed", String(cooldownsDisabled));
    if (!player) return;
    this.invulnBtn.classList.toggle("is-active", player.invincible);
    setWidth(this.hpFill, `${clamp01(player.hp / player.maxHp) * 100}%`);
    setText(this.hpVal, `${Math.round(player.hp)} / ${player.maxHp}`);
    setWidth(this.mpFill, `${clamp01(player.mp / player.maxMp) * 100}%`);
    setText(this.mpVal, `${Math.round(player.mp)} / ${player.maxMp}`);
  }
}
