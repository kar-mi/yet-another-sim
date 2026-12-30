import { el } from "./dom";

export class LoadingOverlay {
  private readonly element = el("div", { id: "yas-loading" }, [
    el("div", { className: "yas-loading-spinner" }),
    el("div", { className: "yas-loading-label", textContent: "LOADING" }),
  ]);
  private hideTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    this.element.style.display = "none";
    document.body.appendChild(this.element);
  }

  show(durationMs: number): void {
    this.clearTimer();
    this.element.style.display = "flex";
    this.hideTimer = setTimeout(() => {
      this.element.style.display = "none";
      this.hideTimer = null;
    }, durationMs);
  }

  dispose(): void {
    this.clearTimer();
    this.element.remove();
  }

  private clearTimer(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = null;
  }
}
