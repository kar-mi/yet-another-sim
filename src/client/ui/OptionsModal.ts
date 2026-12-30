import type { BotPatternOption, DecisionDescription } from "@model/protocol";
import { WAYMARK_PRESETS } from "@model/waymarkPresets";
import { clearRngConstraints, loadRngConstraints, saveRngConstraints } from "../rngPrefs";
import { clearWaymarkPreset, loadWaymarkPreset, saveWaymarkPreset } from "../waymarkPrefs";
import type { NetClient } from "../net";
import { el } from "./dom";

type OptionsModalState = {
  raidId: string;
  currentSeed: number | null;
  rngConstraints: Record<string, number>;
  rngDecisions: DecisionDescription[];
  waymarkPresetId: string | null;
  hintsEnabled: boolean;
  botPatternOptions: BotPatternOption[];
  botPatternId: string | null;
  botsInvincible: boolean;
  botsInvisible: boolean;
  isHost: boolean;
};

type OptionsTab = "waymark" | "hints" | "bots" | "rng";

function formatSeed(seed: number | null): string {
  return seed === null ? "-" : `0x${seed.toString(16).padStart(8, "0")}`;
}

export function armRngConstraints(net: NetClient, raidId: string): void {
  const constraints = loadRngConstraints(raidId);
  if (Object.keys(constraints).length === 0) return;
  net.send({ type: "setRngConstraints", constraints });
}

export function armWaymark(net: NetClient, raidId: string): void {
  const presetId = loadWaymarkPreset(raidId);
  if (presetId === null) return;
  net.send({ type: "setWaymarkPreset", presetId });
}

function createSwitch(onChange: (enabled: boolean) => void): HTMLInputElement {
  const input = el("input", { type: "checkbox", className: "yas-switch", attrs: { role: "switch" } });
  input.addEventListener("change", () => onChange(input.checked));
  return input;
}

function createRow(label: string, control: HTMLElement): HTMLLabelElement {
  return el("label", { className: "yas-rng-row" }, [el("span", { textContent: label }), control]);
}

export class OptionsModal {
  private readonly modal = el("div", { id: "yas-rng-modal" });
  private readonly waymarkSelect = el("select", { className: "yas-rng-select" }, [
    el("option", { value: "", textContent: "Default" }),
    ...WAYMARK_PRESETS.map(preset => el("option", { value: preset.id, textContent: preset.name })),
  ]);
  private readonly hintsInput = createSwitch(enabled => this.net.send({ type: "setHintsEnabled", enabled }));
  private readonly botsSelect = el("select", { className: "yas-rng-select" });
  private readonly botsNote = el("div", { className: "yas-rng-note" });
  private readonly botsInvincibleInput = createSwitch(enabled => this.net.send({ type: "setBotsInvincible", enabled }));
  private readonly botsInvisibleInput = createSwitch(enabled => this.net.send({ type: "setBotsInvisible", enabled }));
  private readonly currentSeed = el("span", { className: "yas-rng-seed" });
  private readonly overrideText = el("div", { className: "yas-rng-note" });
  private readonly errorText = el("div", { className: "yas-rng-error" });
  private readonly decisionList = el("div", { className: "yas-rng-decisions" });
  private readonly tabs: { id: OptionsTab; button: HTMLButtonElement; body: HTMLElement }[];
  private readonly unsubscribe: () => void;
  private selects: HTMLSelectElement[] = [];
  private dirty = false;

  constructor(private readonly net: NetClient, private state: OptionsModalState) {
    this.modal.style.display = "none";
    this.waymarkSelect.addEventListener("change", () => this.applyWaymark());
    this.botsSelect.addEventListener("change", () => {
      this.net.send({ type: "setBotPattern", patternId: this.botsSelect.value });
    });
    this.tabs = [
      this.createTab("waymark", "WAYMARK", [
        el("div", { className: "yas-rng-note", textContent: "Ground marker layout for this pull." }),
        createRow("Waymark preset", this.waymarkSelect),
      ]),
      this.createTab("hints", "HINTS", [
        el("div", { className: "yas-rng-note", textContent: "Timed tips from the bot pattern, shown in the MSGS box." }),
        createRow("Show hints", this.hintsInput),
      ]),
      this.createTab("bots", "BOTS", [
        this.botsNote,
        createRow("Bot pattern", this.botsSelect),
        el("div", { className: "yas-rng-note", textContent: "Applies immediately to every bot-controlled slot." }),
        createRow("All bots invincible", this.botsInvincibleInput),
        createRow("All bots invisible", this.botsInvisibleInput),
      ]),
      this.createTab("rng", "RNG", this.createRngBody()),
    ];

    const closeBtn = el("button", { type: "button", className: "yas-rng-close", textContent: "CLOSE" });
    closeBtn.addEventListener("click", () => this.close());
    this.modal.appendChild(el("div", { className: "yas-raid-modal-panel yas-rng-panel" }, [
      el("div", { className: "yas-raid-modal-header" }, [
        el("div", { className: "yas-menu-subtitle", textContent: "RAID SETUP" }),
        closeBtn,
      ]),
      el("div", { className: "yas-rng-note", textContent: "For camera, keybinds and display settings, click the ⚙ gear (top-right)." }),
      el("div", { className: "yas-options-tabs" }, this.tabs.map(tab => tab.button)),
      ...this.tabs.map(tab => tab.body),
    ]));
    this.setActiveTab("waymark");

    this.modal.addEventListener("click", event => { if (event.target === this.modal) this.close(); });
    this.unsubscribe = net.on("rngConstraintsResult", message => {
      if (!message.ok) clearRngConstraints(this.state.raidId);
      this.errorText.textContent = message.ok ? "" : "Saved RNG choices are invalid and were cleared.";
    });
    document.addEventListener("keydown", this.onKeydown);
    document.body.appendChild(this.modal);
  }

  open(): void {
    if (!this.state.isHost) return;
    this.errorText.textContent = "";
    this.renderPull();
    this.renderBots();
    this.renderDecisions();
    this.modal.style.display = "flex";
    this.tabs[0]?.button.focus();
  }

  update(next: Partial<OptionsModalState>): void {
    this.state = { ...this.state, ...next };
    if (!this.isOpen) return;
    this.renderPull();
    this.renderBots();
    if (this.dirty) this.renderHeader();
    else this.renderDecisions();
  }

  dispose(): void {
    this.unsubscribe();
    document.removeEventListener("keydown", this.onKeydown);
    this.modal.remove();
  }

  private get isOpen(): boolean {
    return this.modal.style.display !== "none";
  }

  private close(): void {
    if (!this.isOpen) return;
    if (this.dirty) {
      this.dirty = false;
      this.applySelection();
    }
    this.modal.style.display = "none";
  }

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") this.close();
  };

  private createTab(id: OptionsTab, label: string, children: HTMLElement[]): { id: OptionsTab; button: HTMLButtonElement; body: HTMLElement } {
    const button = el("button", { type: "button", className: "yas-options-tab", textContent: label });
    button.addEventListener("click", () => this.setActiveTab(id));
    return { id, button, body: el("div", { className: "yas-rng-body" }, children) };
  }

  private setActiveTab(active: OptionsTab): void {
    for (const tab of this.tabs) {
      tab.button.classList.toggle("is-active", tab.id === active);
      tab.body.style.display = tab.id === active ? "" : "none";
    }
  }

  private createRngBody(): HTMLElement[] {
    const resetBtn = el("button", { type: "button", className: "yas-rng-random", textContent: "RESET" });
    resetBtn.addEventListener("click", () => this.resetSelection());
    return [
      el("div", { className: "yas-rng-current" }, [
        el("span", { textContent: "Current pull seed" }),
        this.currentSeed,
      ]),
      this.overrideText,
      this.decisionList,
      el("div", { className: "yas-rng-actions" }, [resetBtn]),
      this.errorText,
    ];
  }

  private applyWaymark(): void {
    const presetId = this.waymarkSelect.value || null;
    if (presetId) saveWaymarkPreset(this.state.raidId, presetId);
    else clearWaymarkPreset(this.state.raidId);
    this.net.send({ type: "setWaymarkPreset", presetId });
  }

  private applySelection(): void {
    const constraints: Record<string, number> = {};
    for (const select of this.selects) {
      if (select.value !== "") constraints[select.dataset.key!] = Number(select.value);
    }
    if (Object.keys(constraints).length === 0) clearRngConstraints(this.state.raidId);
    else saveRngConstraints(this.state.raidId, constraints);
    this.errorText.textContent = "";
    this.net.send({ type: "setRngConstraints", constraints });
  }

  private resetSelection(): void {
    this.dirty = false;
    this.errorText.textContent = "";
    clearRngConstraints(this.state.raidId);
    for (const select of this.selects) select.value = "";
    this.net.send({ type: "setRngConstraints", constraints: {} });
  }

  private renderPull(): void {
    this.waymarkSelect.value = this.state.waymarkPresetId ?? "";
    this.hintsInput.checked = this.state.hintsEnabled;
  }

  private renderBots(): void {
    const { botPatternOptions, botPatternId } = this.state;
    this.botsSelect.replaceChildren(...botPatternOptions.map(option => el("option", { value: option.id, textContent: option.name })));
    const hasChoice = botPatternOptions.length > 1;
    this.botsSelect.disabled = !hasChoice;
    this.botsNote.textContent = botPatternOptions.length === 0
      ? "This raid has no bot-controlled movement."
      : hasChoice ? "" : "No alternate patterns for this raid.";
    if (botPatternId !== null) this.botsSelect.value = botPatternId;
    this.botsInvincibleInput.checked = this.state.botsInvincible;
    this.botsInvisibleInput.checked = this.state.botsInvisible;
  }

  private renderHeader(): void {
    this.currentSeed.textContent = formatSeed(this.state.currentSeed);
    this.overrideText.textContent = Object.keys(this.state.rngConstraints).length === 0
      ? "Unconstrained choices reroll from a fresh seed each pull."
      : "Selected outcomes stay fixed; RNG choices reroll each pull.";
  }

  private renderDecisions(): void {
    this.renderHeader();
    this.selects = [];
    this.decisionList.replaceChildren();
    if (this.state.rngDecisions.length === 0) {
      this.decisionList.appendChild(el("div", { className: "yas-rng-note", textContent: "No pre-pull RNG choices for this raid." }));
      return;
    }
    const saved = loadRngConstraints(this.state.raidId);
    for (const decision of this.state.rngDecisions) {
      const select = this.createDecisionSelect(decision, saved[decision.key]);
      this.selects.push(select);
      this.decisionList.appendChild(createRow(decision.label, select));
    }
  }

  private createDecisionSelect(decision: DecisionDescription, savedValue: number | undefined): HTMLSelectElement {
    const select = el("select", { className: "yas-rng-select", attrs: { "data-key": decision.key } }, [
      el("option", { value: "", textContent: "RNG" }),
      ...decision.options.map((option, i) => el("option", { value: String(i), textContent: option })),
    ]);
    if (savedValue !== undefined && Number.isInteger(savedValue) && savedValue >= 0 && savedValue < decision.options.length) {
      select.value = String(savedValue);
    }
    select.addEventListener("change", () => {
      this.dirty = true;
      this.errorText.textContent = "";
    });
    return select;
  }
}
