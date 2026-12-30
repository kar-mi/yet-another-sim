import type { InputController } from "../input";
import { ACTIONS, CONTROLLER_GLYPHS, KEY_BINDING_LABELS, comboLabel, DEFAULT_CONTROLLER_BINDINGS } from "../actions";
import { DEFAULT_BINDINGS, keyLabel, saveSettings } from "../settings";
import type { ActionId } from "../actions";
import type { ControllerType, KeyBindings, Settings } from "../settings";
import type { BabylonRenderer } from "../render/BabylonRenderer";
import pkg from "../../../package.json";
import type { HudLayoutManager } from "./HudLayoutManager";
import type { GuidedTour } from "./GuidedTour";

type SettingsRenderer = Pick<BabylonRenderer, "applySettings" | "setControllerType">;

export interface SettingsPanelDependencies {
  settings: Settings;
  input: InputController;
  hudLayout: HudLayoutManager;
  tour: GuidedTour;
}

function byId<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

function isActionId(action: string | undefined): action is ActionId {
  return !!action && action in ACTIONS;
}

export class SettingsPanel {
  private readonly settings: Settings;
  private readonly input: InputController;
  private readonly hudLayout: HudLayoutManager;
  private readonly tour: GuidedTour;
  private readonly panel = byId("settings-panel");
  private readonly controllerBadge = byId("controller-type-badge");
  private readonly controllerName = byId("controller-name");
  private readonly controllerSelect = byId<HTMLSelectElement>("controller-select");
  private readonly listeners = new AbortController();
  private renderer: SettingsRenderer | null = null;
  private controllerType: ControllerType = "unknown";

  constructor({ settings, input, hudLayout, tour }: SettingsPanelDependencies) {
    this.settings = settings;
    this.input = input;
    this.hudLayout = hudLayout;
    this.tour = tour;

    this.applyUiScale();
    this.applyUiFont();
    this.syncKeybindLabels();
    this.bindPanels();
    this.bindCamera();
    this.bindDisplay();
    this.bindControlScheme();
    this.bindTabs();
    this.bindControllerSelect();
    this.bindKeyboardRebinding();
    this.bindControllerRebinding();
  }

  attachRenderer(renderer: SettingsRenderer): void {
    this.renderer = renderer;
  }

  detachRenderer(): void {
    this.renderer = null;
  }

  applyToRenderer(): void {
    this.input.setControlScheme(this.settings.controlScheme);
    this.renderer?.applySettings(this.settings);
  }

  syncKeybindLabels(): void {
    document.querySelectorAll<HTMLElement>(".keybind-row").forEach(row => {
      const action = row.dataset.action as keyof KeyBindings;
      const label = row.querySelector<HTMLElement>(".keybind-label");
      if (label) label.textContent = KEY_BINDING_LABELS[action];
    });
    document.querySelectorAll<HTMLButtonElement>(".keybind-btn").forEach(btn => {
      const action = btn.dataset.action as keyof KeyBindings;
      btn.textContent = keyLabel(this.settings.keyBindings[action]);
    });
    const glyphs = CONTROLLER_GLYPHS[this.controllerType];
    document.querySelectorAll<HTMLElement>(".keybind-controller").forEach(label => {
      if (label.dataset.controllerLabel) {
        label.textContent = label.dataset.controllerLabel;
        return;
      }
      const action = label.dataset.action;
      label.textContent = isActionId(action) ? comboLabel(this.settings.controllerBindings[action], glyphs) : "";
    });
  }

  readonly updateController = (): void => {
    const list = this.input.listControllers();
    this.controllerSelect.replaceChildren();
    for (const c of list) {
      const opt = document.createElement("option");
      opt.value = String(c.index);
      opt.textContent = `${c.type.toUpperCase()} — ${c.name}`;
      this.controllerSelect.appendChild(opt);
    }
    this.controllerSelect.classList.toggle("is-hidden", list.length <= 1);

    const info = this.input.getControllerInfo();
    if (info) {
      this.controllerSelect.value = String(info.index);
      this.controllerBadge.textContent = info.type.toUpperCase();
      this.controllerBadge.className = `controller-badge controller-badge--${info.type}`;
      this.controllerName.textContent = info.name;
      this.controllerType = info.type;
      this.renderer?.setControllerType(info.type);
    } else {
      this.controllerBadge.textContent = "NO CONTROLLER";
      this.controllerBadge.className = "controller-badge controller-badge--none";
      this.controllerName.textContent = "";
      this.controllerType = "unknown";
    }
    this.syncKeybindLabels();
  };

  dispose(): void {
    this.listeners.abort();
    this.renderer = null;
  }

  private listen(target: EventTarget, type: string, handler: () => void): void {
    target.addEventListener(type, handler, { signal: this.listeners.signal });
  }

  private saveAndApply(): void {
    saveSettings(this.settings);
    this.applyToRenderer();
  }

  private applyUiScale(): void {
    document.documentElement.style.setProperty("--ui-scale", String(this.settings.uiScale));
    this.hudLayout.setUiScale(this.settings.uiScale);
  }

  private applyUiFont(): void {
    const readable = this.settings.uiFont === "readable";
    document.documentElement.style.setProperty("--px-font", readable ? "var(--font-readable)" : "var(--font-pixel)");
    document.documentElement.style.setProperty("--px-font-adjust", readable ? "var(--font-readable-adjust)" : "none");
  }

  private bindPanels(): void {
    byId("info-version").textContent = `v${pkg.version}`;
    this.bindPanel("settings-btn", "settings-close", this.panel);
    this.bindPanel("info-btn", "info-close", byId("info-panel"));
    this.listen(byId("info-getting-started"), "click", () => {
      byId("info-close").click();
      this.tour.show();
    });
    for (const id of ["edit-hud-btn", "hud-edit-btn"]) {
      this.listen(byId(id), "click", () => this.openHudEditor());
    }
  }

  private bindPanel(openBtnId: string, closeBtnId: string, panel: HTMLElement): void {
    this.listen(byId(openBtnId), "click", () => {
      panel.style.display = "block";
      this.hudLayout.setHudHidden(true);
    });
    this.listen(byId(closeBtnId), "click", () => {
      panel.style.display = "none";
      this.hudLayout.setHudHidden(false);
    });
  }

  private openHudEditor(): void {
    if (!this.hudLayout.hasGroups()) return;
    this.panel.style.display = "none";
    this.hudLayout.setHudHidden(false);
    this.hudLayout.enterEditMode();
  }

  private bindSlider(inputId: string, valueId: string, key: "mouseSensitivity" | "controllerSensitivity" | "cameraAccelStrength"): void {
    const slider = byId<HTMLInputElement>(inputId);
    const label = byId(valueId);
    slider.value = String(this.settings[key]);
    label.textContent = this.settings[key].toFixed(1);
    this.listen(slider, "input", () => {
      const value = parseFloat(slider.value);
      label.textContent = value.toFixed(1);
      this.settings[key] = value;
      this.saveAndApply();
    });
  }

  private bindToggle(inputId: string, key: "cameraAccel" | "renderedPlayerHealthBars"): void {
    const toggle = byId<HTMLInputElement>(inputId);
    toggle.checked = this.settings[key];
    this.listen(toggle, "change", () => {
      this.settings[key] = toggle.checked;
      this.saveAndApply();
    });
  }

  private bindCamera(): void {
    this.bindSlider("sensitivity-slider", "sensitivity-val", "mouseSensitivity");
    this.bindSlider("ctrl-sens-slider", "ctrl-sens-val", "controllerSensitivity");
    this.bindSlider("cam-accel-strength", "cam-accel-strength-val", "cameraAccelStrength");
    this.bindToggle("cam-accel-toggle", "cameraAccel");
  }

  private bindDisplay(): void {
    this.bindToggle("rendered-player-hp-toggle", "renderedPlayerHealthBars");

    document.querySelectorAll<HTMLInputElement>('input[name="uiScale"]').forEach(btn => {
      btn.checked = parseFloat(btn.value) === this.settings.uiScale;
      this.listen(btn, "change", () => {
        if (!btn.checked) return;
        this.settings.uiScale = parseFloat(btn.value);
        saveSettings(this.settings);
        this.applyUiScale();
      });
    });

    const renderScaleSelect = byId<HTMLSelectElement>("render-scale-select");
    renderScaleSelect.value = String(this.settings.renderScale);
    this.listen(renderScaleSelect, "change", () => {
      this.settings.renderScale = Number(renderScaleSelect.value) as Settings["renderScale"];
      this.saveAndApply();
    });

    const uiFontSelect = byId<HTMLSelectElement>("ui-font-select");
    uiFontSelect.value = this.settings.uiFont;
    this.listen(uiFontSelect, "change", () => {
      this.settings.uiFont = uiFontSelect.value as Settings["uiFont"];
      saveSettings(this.settings);
      this.applyUiFont();
    });
  }

  private bindControlScheme(): void {
    document.querySelectorAll<HTMLInputElement>('input[name="controlScheme"]').forEach(btn => {
      btn.checked = btn.value === this.settings.controlScheme;
      this.listen(btn, "change", () => {
        if (!btn.checked) return;
        this.settings.controlScheme = btn.value as Settings["controlScheme"];
        this.saveAndApply();
      });
    });
  }

  private bindTabs(): void {
    document.querySelectorAll<HTMLButtonElement>(".settings-tab").forEach(tab => {
      this.listen(tab, "click", () => {
        document.querySelectorAll(".settings-tab").forEach(t => t.classList.remove("active"));
        tab.classList.add("active");
        const target = tab.dataset.tab!;
        document.querySelectorAll<HTMLElement>("[id^='tab-']").forEach(panel => {
          panel.classList.toggle("active", panel.id === `tab-${target}`);
        });
      });
    });
  }

  private bindControllerSelect(): void {
    this.listen(this.controllerSelect, "change", () => {
      this.input.setActiveGamepad(Number(this.controllerSelect.value));
      this.updateController();
    });
    this.listen(window, "gamepadconnected", this.updateController);
    this.listen(window, "gamepaddisconnected", this.updateController);
    this.updateController();
  }

  private bindKeyboardRebinding(): void {
    this.listen(byId("reset-keybinds"), "click", () => {
      this.settings.keyBindings = { ...DEFAULT_BINDINGS };
      this.settings.controllerBindings = { ...DEFAULT_CONTROLLER_BINDINGS };
      this.syncKeybindLabels();
      this.input.setKeyBindings(this.settings.keyBindings);
      this.input.setControllerBindings(this.settings.controllerBindings);
      this.saveAndApply();
    });
    document.querySelectorAll<HTMLButtonElement>(".keybind-btn").forEach(btn => {
      this.listen(btn, "click", () => this.captureKey(btn));
    });
  }

  private captureKey(btn: HTMLButtonElement): void {
    if (btn.classList.contains("keybind-listening")) return;
    btn.classList.add("keybind-listening");
    const previous = btn.textContent!;
    btn.textContent = "...";

    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        btn.textContent = previous;
      } else {
        this.settings.keyBindings[btn.dataset.action as keyof KeyBindings] = e.code;
        btn.textContent = keyLabel(e.code);
        this.input.setKeyBindings(this.settings.keyBindings);
        this.saveAndApply();
      }
      btn.classList.remove("keybind-listening");
      window.removeEventListener("keydown", onKey, true);
    };
    window.addEventListener("keydown", onKey, true);
  }

  private bindControllerRebinding(): void {
    document.querySelectorAll<HTMLButtonElement>(".keybind-controller-btn").forEach(btn => {
      this.listen(btn, "click", () => this.captureControllerCombo(btn));
    });
  }

  private captureControllerCombo(btn: HTMLButtonElement): void {
    if (btn.classList.contains("keybind-listening")) return;
    btn.classList.add("keybind-listening");
    const previous = btn.textContent!;
    btn.textContent = "...";

    let raf = 0;
    const finish = () => {
      btn.classList.remove("keybind-listening");
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onEsc, true);
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.code !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      btn.textContent = previous;
      finish();
    };
    window.addEventListener("keydown", onEsc, true);

    let armed = false;
    const poll = () => {
      const combo = this.input.readControllerCombo();
      if (!armed) {
        if (!combo) armed = true;
      } else if (combo) {
        this.settings.controllerBindings[btn.dataset.action as ActionId] = combo;
        saveSettings(this.settings);
        this.input.setControllerBindings(this.settings.controllerBindings);
        this.syncKeybindLabels();
        finish();
        return;
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
  }
}
