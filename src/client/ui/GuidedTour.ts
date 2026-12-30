import type { InputController } from "../input";
import { createElement, el } from "./dom";
import type { HudLayoutManager } from "./HudLayoutManager";
import { buildTourSteps, RAID_SELECTOR_TARGET, type TourStep } from "./guidedTourModel";

const SEEN_KEY = "yas_seen_welcome";
const REPOSITION_MS = 250;
const HALO_PAD = 8;
const CARD_GAP = 14;

interface SimulatorTourContext {
  isHost: boolean;
  hasReplayButton: boolean;
  hudLayout: HudLayoutManager;
}

function hasSeenWelcome(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markWelcomeSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
  }
}

function focusable(root: HTMLElement): HTMLElement[] {
  const selector = "button, [href], input, select, textarea, [tabindex]:not([tabindex=\"-1\"])";
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(node => !node.hasAttribute("disabled"));
}

class TourRun {
  private readonly blocker = createElement("div", "yas-tour-blocker");
  private readonly halo = createElement("div", "yas-tour-halo");
  private readonly card = el("div", {
    className: "yas-tour-card",
    attrs: { role: "dialog", "aria-modal": "true", "aria-label": "Getting started", tabindex: "-1" },
  });
  private readonly root = el("div", { id: "yas-tour" }, [this.blocker, this.halo, this.card]);
  private readonly previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  private readonly inSimulator: boolean;
  private readonly timer: number;
  private index = 0;
  private selectorRevealed = false;

  constructor(
    private readonly steps: TourStep[],
    private readonly context: SimulatorTourContext | null,
    private readonly onExit: (resumeInSimulator: boolean) => void,
  ) {
    this.inSimulator = context !== null;
    document.body.appendChild(this.root);
    document.addEventListener("keydown", this.onKeydown, true);
    document.addEventListener("keyup", this.swallow, true);
    window.addEventListener("resize", this.layout);
    this.timer = window.setInterval(this.layout, REPOSITION_MS);
    this.render();
  }

  dispose(): void {
    window.clearInterval(this.timer);
    window.removeEventListener("resize", this.layout);
    document.removeEventListener("keydown", this.onKeydown, true);
    document.removeEventListener("keyup", this.swallow, true);
    this.setSelectorRevealed(false);
    this.root.remove();
    this.previousFocus?.focus();
  }

  private exit(resumeInSimulator = false): void {
    markWelcomeSeen();
    this.onExit(resumeInSimulator);
  }

  private setSelectorRevealed(revealed: boolean): void {
    if (revealed === this.selectorRevealed || !this.context) return;
    this.selectorRevealed = revealed;
    this.context.hudLayout.setGroupRevealed("raidselector", revealed);
  }

  private readonly layout = (): void => {
    const scale = Number(getComputedStyle(document.documentElement).getPropertyValue("--ui-scale")) || 1;
    const viewW = innerWidth / scale;
    const viewH = innerHeight / scale;
    this.card.style.maxWidth = `${viewW - 24}px`;
    this.card.style.maxHeight = `${viewH - 24}px`;
    const cardBox = this.card.getBoundingClientRect();
    const cardW = cardBox.width / scale;
    const cardH = cardBox.height / scale;

    const step = this.steps[this.index];
    const target = step.target ? document.querySelector<HTMLElement>(step.target) : null;
    const box = target?.getBoundingClientRect();
    if (!box || box.width === 0 || box.height === 0) {
      this.halo.style.display = "none";
      this.blocker.classList.add("is-dim");
      this.card.style.left = `${Math.max(0, (viewW - cardW) / 2)}px`;
      this.card.style.top = `${Math.max(0, (viewH - cardH) / 2)}px`;
      return;
    }
    const left = box.left / scale;
    const top = box.top / scale;
    const width = box.width / scale;
    const height = box.height / scale;

    this.halo.style.display = "";
    this.blocker.classList.remove("is-dim");
    Object.assign(this.halo.style, {
      left: `${left - HALO_PAD}px`,
      top: `${top - HALO_PAD}px`,
      width: `${width + HALO_PAD * 2}px`,
      height: `${height + HALO_PAD * 2}px`,
    });

    const below = top + height + CARD_GAP;
    const above = top - CARD_GAP - cardH;
    const leftOf = left - CARD_GAP - cardW;
    let x = left + width / 2 - cardW / 2;
    let y: number;
    if (below + cardH <= viewH) {
      y = below;
    } else if (above >= 0) {
      y = above;
    } else {
      y = top + height / 2 - cardH / 2;
      x = leftOf >= 0 ? leftOf : left + width + CARD_GAP;
    }
    this.card.style.left = `${Math.max(8, Math.min(x, viewW - cardW - 8))}px`;
    this.card.style.top = `${Math.max(8, Math.min(y, viewH - cardH - 8))}px`;
  };

  private render(): void {
    const step = this.steps[this.index];
    this.setSelectorRevealed(step.target === RAID_SELECTOR_TARGET);

    const closeBtn = createElement("button", "yas-tour-close", "×");
    closeBtn.type = "button";
    closeBtn.ariaLabel = "Close tour";
    closeBtn.addEventListener("click", () => this.exit());

    const body = createElement("div", "yas-tour-body");
    if (step.sections) {
      body.append(
        createElement("div", "yas-menu-title", "YET ANOTHER SIM"),
        createElement("div", "yas-menu-subtitle", step.title),
      );
      for (const section of step.sections) {
        const sectionEl = createElement("div", "yas-welcome-section");
        sectionEl.append(
          createElement("div", "yas-welcome-section-title", section.title),
          createElement("div", "yas-welcome-section-body", section.body),
        );
        body.appendChild(sectionEl);
      }
    } else {
      body.append(
        createElement("div", "yas-tour-step-title", step.title),
        createElement("div", "yas-welcome-section-body", step.body ?? ""),
      );
    }
    if (step.footnote) body.appendChild(createElement("div", "yas-tour-footnote", step.footnote));

    const isLast = this.index === this.steps.length - 1;
    const nextBtn = createElement("button", "yas-menu-start", isLast && this.inSimulator ? "DONE" : "NEXT");
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () => {
      if (!isLast) {
        this.index += 1;
        this.render();
        return;
      }
      this.exit(!this.inSimulator);
    });

    const footer = createElement("div", "yas-tour-footer");
    if (this.steps.length > 1) footer.appendChild(createElement("span", "yas-tour-progress", `${this.index + 1} / ${this.steps.length}`));
    footer.appendChild(nextBtn);

    this.card.replaceChildren(closeBtn, body, footer);
    this.layout();
    nextBtn.focus();
  }

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.exit();
      return;
    }
    if (event.key === "Tab") {
      const items = focusable(this.card);
      if (items.length > 0) {
        const first = items[0];
        const last = items[items.length - 1];
        const current = document.activeElement;
        if (event.shiftKey && (current === first || !this.card.contains(current))) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (current === last || !this.card.contains(current))) {
          event.preventDefault();
          first.focus();
        }
      }
    }
    event.stopPropagation();
  };

  private readonly swallow = (event: Event): void => event.stopPropagation();
}

export class GuidedTour {
  private context: SimulatorTourContext | null = null;
  private run: TourRun | null = null;
  private resumeInSimulator = false;

  constructor(private readonly input: Pick<InputController, "setGameplayInputSuppressed">) {}

  enterSimulator(context: SimulatorTourContext): void {
    this.context = context;
    if (!hasSeenWelcome() || this.resumeInSimulator) {
      this.resumeInSimulator = false;
      this.show();
    }
  }

  leaveSimulator(): void {
    this.context = null;
    this.dispose();
  }

  show(): void {
    if (this.run) return;
    const { context } = this;
    const steps = buildTourSteps({
      inSimulator: context !== null,
      isHost: context?.isHost ?? false,
      hasReplayButton: context?.hasReplayButton ?? false,
    });
    this.input.setGameplayInputSuppressed(true);
    this.run = new TourRun(steps, context, resumeInSimulator => {
      if (resumeInSimulator) this.resumeInSimulator = true;
      this.dispose();
    });
  }

  dispose(): void {
    if (!this.run) return;
    this.run.dispose();
    this.run = null;
    this.input.setGameplayInputSuppressed(false);
  }
}
