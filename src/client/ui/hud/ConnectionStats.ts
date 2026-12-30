import { createElement, el } from "../dom";

const FPS_REFRESH_MS = 250;
const PING_AVERAGE_SAMPLES = 15;

export class ConnectionStats {
  readonly element = el("div", { id: "yas-fps" });
  private readonly fpsEl = this.addRow("FPS");
  private readonly pingEl = this.addRow("PING");
  private readonly averagePingEl = this.addRow("AVG PING");
  private readonly pingSamples: number[] = [];
  private fpsShown = -1;
  private fpsUpdatedAt = 0;

  setFps(fps: number, now: number): void {
    if (!Number.isFinite(fps) || now - this.fpsUpdatedAt < FPS_REFRESH_MS) return;
    this.fpsUpdatedAt = now;
    const rounded = Math.round(fps);
    if (rounded === this.fpsShown) return;
    this.fpsShown = rounded;
    this.fpsEl.textContent = String(rounded);
  }

  setPing(ms: number): void {
    this.pingSamples.push(ms);
    if (this.pingSamples.length > PING_AVERAGE_SAMPLES) this.pingSamples.shift();
    const average = this.pingSamples.reduce((sum, sample) => sum + sample, 0) / this.pingSamples.length;
    this.pingEl.textContent = `${ms}ms`;
    this.averagePingEl.textContent = `${Math.round(average)}ms`;
  }

  private addRow(label: string): HTMLSpanElement {
    const valueEl = createElement("span", "yas-fps-val", "--");
    this.element.append(el("div", { className: "yas-stat-row" }, [createElement("span", "yas-session-label", label), valueEl]));
    return valueEl;
  }
}
