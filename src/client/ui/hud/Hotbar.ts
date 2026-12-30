import type { Player } from "@model/types";
import { ANTI_KB_COOLDOWN, PROVOKE_COOLDOWN, SPRINT_COOLDOWN } from "@shared/constants";
import { remainingTime } from "@status";
import {
  ACTIONS,
  CONTROLLER_DPAD_BUTTONS,
  CONTROLLER_FACE_BUTTONS,
  CONTROLLER_GLYPHS,
  KEYBOARD_HOTBAR_SLOT_COUNT,
  actionForCombo,
  actionForKeyboardSlot,
  buttonGlyph,
  type ActionId,
  type ControllerButtonId,
} from "../../actions";
import type { InputController } from "../../input";
import { keyLabel, type ControllerType, type Settings } from "../../settings";
import { renderControllerSlot, renderKeyboardSlot, setBackground, setText } from "../hudPresentation";

export type HotbarInput = Pick<InputController, "triggerAction" | "getActiveModifier">;

type SkillReading = { activeSecs: number; cooldownSecs: number; cooldownMax: number };

const SKILL_READINGS: Partial<Record<ActionId, (player: Player, time: number) => SkillReading>> = {
  sprint: (player, time) => ({ activeSecs: remainingTime(player, "sprint", time), cooldownSecs: player.sprintCooldown, cooldownMax: SPRINT_COOLDOWN }),
  antiKnockback: (player, time) => ({ activeSecs: remainingTime(player, "arms_length", time), cooldownSecs: player.antiKbCooldown, cooldownMax: ANTI_KB_COOLDOWN }),
  provoke: player => ({ activeSecs: 0, cooldownSecs: player.provokeCooldown, cooldownMax: PROVOKE_COOLDOWN }),
};

const TANK_ONLY: ActionId = "provoke";

class SkillSlot {
  private readonly overlay: HTMLElement;
  private readonly text: HTMLElement;

  constructor(readonly element: HTMLElement) {
    this.overlay = element.querySelector<HTMLElement>(".yas-cd-overlay")!;
    this.text = element.querySelector<HTMLElement>(".yas-cd-text")!;
  }

  hideCooldown(): void {
    this.overlay.style.display = "none";
    this.text.style.display = "none";
  }

  sync({ activeSecs, cooldownSecs, cooldownMax }: SkillReading, previousCooldown: number): void {
    const onCooldown = cooldownSecs > 0;
    if (onCooldown) {
      const elapsed = Math.round((1 - cooldownSecs / cooldownMax) * 360);
      this.overlay.style.display = "block";
      setBackground(this.overlay, `conic-gradient(from -90deg, transparent ${elapsed}deg, rgba(0,0,8,0.82) ${elapsed}deg)`);
      this.text.style.display = "flex";
      setText(this.text, Math.ceil(cooldownSecs).toString());
    } else {
      this.hideCooldown();
      if (previousCooldown > 0) this.playReady();
    }
    this.element.classList.toggle("yas-slot-sprint-running", activeSecs > 0 && !onCooldown);
  }

  private playReady(): void {
    this.element.classList.remove("yas-slot-ready");
    void this.element.offsetWidth;
    this.element.classList.add("yas-slot-ready");
    this.element.addEventListener("animationend", () => this.element.classList.remove("yas-slot-ready"), { once: true });
  }
}

class KeyboardHotbar {
  private readonly keybindEls: HTMLElement[];
  private readonly skills: { action: ActionId; slot: SkillSlot; previousCooldown: number }[];

  constructor(readonly element: HTMLElement, input: HotbarInput) {
    element.innerHTML = Array.from({ length: KEYBOARD_HOTBAR_SLOT_COUNT }, (_, slot) => renderKeyboardSlot(slot)).join("");
    this.keybindEls = Array.from(element.querySelectorAll<HTMLElement>(".yas-keybind"));
    this.skills = (Object.keys(SKILL_READINGS) as ActionId[]).map(action => {
      const slot = new SkillSlot(element.querySelector<HTMLElement>(`[data-slot='${ACTIONS[action].keyboardSlot}']`)!);
      slot.element.addEventListener("click", () => input.triggerAction(action));
      return { action, slot, previousCooldown: 0 };
    });
  }

  applyBindings(bindings: Settings["keyBindings"]): void {
    this.keybindEls.forEach((keybindEl, index) => {
      const action = actionForKeyboardSlot(index);
      keybindEl.textContent = action ? keyLabel(bindings[ACTIONS[action].keyBinding]) : "";
    });
  }

  sync(player: Player, time: number): void {
    for (const skill of this.skills) {
      if (skill.action === TANK_ONLY) {
        const isTank = player.role === "tank";
        skill.slot.element.style.display = isTank ? "" : "none";
        if (!isTank) continue;
      }
      const reading = SKILL_READINGS[skill.action]!(player, time);
      skill.slot.sync(reading, skill.previousCooldown);
      skill.previousCooldown = reading.cooldownSecs;
    }
  }
}

type ControllerSlot = { slot: SkillSlot; keybindEl: HTMLElement; iconEl: HTMLElement; nameEl: HTMLElement; action?: ActionId };

class ControllerHotbar {
  private readonly slots = new Map<ControllerButtonId, ControllerSlot>();
  private readonly separatorEl: HTMLElement;
  private readonly previousCooldowns = new Map<ActionId, number>();
  private type: ControllerType = "unknown";

  constructor(readonly element: HTMLElement, private readonly input: HotbarInput) {
    element.innerHTML = `
      <div class="yas-controller-diamond">
        ${CONTROLLER_FACE_BUTTONS.map(renderControllerSlot).join("")}
      </div>
      <div class="yas-ctrl-separator">—</div>
      <div class="yas-controller-diamond">
        ${CONTROLLER_DPAD_BUTTONS.map(renderControllerSlot).join("")}
      </div>`;
    this.separatorEl = element.querySelector<HTMLElement>(".yas-ctrl-separator")!;
    for (const button of [...CONTROLLER_FACE_BUTTONS, ...CONTROLLER_DPAD_BUTTONS]) {
      const slotEl = element.querySelector<HTMLElement>(`[data-ctrl-btn='${button}']`)!;
      const view: ControllerSlot = {
        slot: new SkillSlot(slotEl),
        keybindEl: slotEl.querySelector<HTMLElement>(".yas-keybind")!,
        iconEl: slotEl.querySelector<HTMLElement>(".yas-slot-icon")!,
        nameEl: slotEl.querySelector<HTMLElement>(".yas-slot-name")!,
      };
      slotEl.addEventListener("click", () => { if (view.action) input.triggerAction(view.action); });
      this.slots.set(button, view);
    }
  }

  setType(type: ControllerType): void {
    this.type = type;
    for (const [button, view] of this.slots) view.keybindEl.textContent = buttonGlyph(button, CONTROLLER_GLYPHS[type]);
  }

  sync(player: Player, time: number, bindings: Settings["controllerBindings"]): void {
    const modifier = this.input.getActiveModifier();
    this.separatorEl.textContent = modifier === "none" ? "—" : CONTROLLER_GLYPHS[this.type].modifiers[modifier];
    this.separatorEl.classList.toggle("is-active", modifier !== "none");

    for (const [button, view] of this.slots) {
      const action = actionForCombo(bindings, modifier, button);
      if (!action || (action === TANK_ONLY && player.role !== "tank")) {
        view.action = undefined;
        view.iconEl.textContent = "";
        view.nameEl.textContent = "";
        view.slot.hideCooldown();
        view.slot.element.classList.remove("yas-slot-sprint-running");
        continue;
      }
      view.action = action;
      view.iconEl.textContent = ACTIONS[action].icon;
      view.nameEl.textContent = ACTIONS[action].label;
      const reading = SKILL_READINGS[action]?.(player, time);
      if (!reading) {
        view.slot.hideCooldown();
        continue;
      }
      view.slot.sync(reading, this.previousCooldowns.get(action) ?? 0);
      this.previousCooldowns.set(action, reading.cooldownSecs);
    }
  }
}

export class Hotbar {
  private readonly keyboard: KeyboardHotbar;
  private readonly controller: ControllerHotbar;
  private readonly modeToggleBtn: HTMLButtonElement;
  private settings: Settings | null = null;

  constructor(
    readonly element: HTMLElement,
    input: HotbarInput,
    onModeChange: (hotbarMode: Settings["hotbarMode"]) => void,
  ) {
    this.keyboard = new KeyboardHotbar(element.querySelector<HTMLElement>(".yas-hotbar")!, input);
    this.controller = new ControllerHotbar(element.querySelector<HTMLElement>(".yas-controller-hotbar")!, input);
    this.modeToggleBtn = element.querySelector<HTMLButtonElement>(".yas-hotbar-toggle")!;
    this.modeToggleBtn.addEventListener("click", () => onModeChange(this.settings?.hotbarMode === "kbm" ? "controller" : "kbm"));
    for (const slotEl of element.querySelectorAll<HTMLElement>(".yas-slot")) {
      slotEl.addEventListener("mousedown", () => this.flash(slotEl));
    }
  }

  applySettings(settings: Settings): void {
    this.settings = settings;
    const isController = settings.hotbarMode === "controller";
    this.modeToggleBtn.textContent = isController ? "⌨" : "🎮";
    this.keyboard.element.style.display = isController ? "none" : "flex";
    this.controller.element.style.display = isController ? "flex" : "none";
    if (!isController) this.keyboard.applyBindings(settings.keyBindings);
  }

  setControllerType(type: ControllerType): void {
    this.controller.setType(type);
  }

  sync(player: Player, time: number): void {
    this.keyboard.sync(player, time);
    if (this.settings?.hotbarMode === "controller") this.controller.sync(player, time, this.settings.controllerBindings);
  }

  private flash(slotEl: HTMLElement): void {
    slotEl.classList.remove("yas-slot-flash");
    void slotEl.offsetWidth;
    slotEl.classList.add("yas-slot-flash");
    setTimeout(() => slotEl.classList.remove("yas-slot-flash"), 180);
  }
}
