import { el } from "./ui/dom";

declare const __YAS_DEBUG__: boolean | undefined;

export const PERF_ENABLED = typeof __YAS_DEBUG__ !== "undefined" && __YAS_DEBUG__;

type ClientPerf = {
  rafMs: number;
  rafMaxMs: number;
  droppedFrames: number;
  frameMs: number;
  frameMaxMs: number;
  getViewMs: number;
  getViewMaxMs: number;
  syncMs: number;
  syncMaxMs: number;
  renderMs: number;
  renderMaxMs: number;
  batchFrames: number;
  batchMaxFrames: number;
  applyFramesMs: number;
  applyFramesMaxMs: number;
  appliedTicks: number;
  appliedTicksMax: number;
  snapshotBuffer: number;
  renderDelayMs: number;
  headroomMs: number;
  playbackRate: number;
  extrapolations: number;
  bufferResets: number;
  resyncRequests: number;
  hostSnapshotMs: number;
  hostSnapshotMaxMs: number;
  hostSnapshotBytes: number;
  hostSnapshotMaxBytes: number;
};

const EMPTY_PERF: ClientPerf = {
  rafMs: 0,
  rafMaxMs: 0,
  droppedFrames: 0,
  frameMs: 0,
  frameMaxMs: 0,
  getViewMs: 0,
  getViewMaxMs: 0,
  syncMs: 0,
  syncMaxMs: 0,
  renderMs: 0,
  renderMaxMs: 0,
  batchFrames: 0,
  batchMaxFrames: 0,
  applyFramesMs: 0,
  applyFramesMaxMs: 0,
  appliedTicks: 0,
  appliedTicksMax: 0,
  snapshotBuffer: 0,
  renderDelayMs: 0,
  headroomMs: 0,
  playbackRate: 1,
  extrapolations: 0,
  bufferResets: 0,
  resyncRequests: 0,
  hostSnapshotMs: 0,
  hostSnapshotMaxMs: 0,
  hostSnapshotBytes: 0,
  hostSnapshotMaxBytes: 0,
};

export class PerfMonitor {
  private readonly perf: ClientPerf = { ...EMPTY_PERF };

  private maxKey<T extends keyof ClientPerf>(key: T, value: number): void {
    if (value > this.perf[key]) this.perf[key] = value as ClientPerf[T];
  }

  recordLoop(sample: {
    rafMs: number;
    frameMs: number;
    getViewMs: number;
    syncMs: number;
    renderMs: number;
  }): void {
    if (!PERF_ENABLED) return;
    this.perf.rafMs = sample.rafMs;
    this.perf.frameMs = sample.frameMs;
    this.perf.getViewMs = sample.getViewMs;
    this.perf.syncMs = sample.syncMs;
    this.perf.renderMs = sample.renderMs;
    this.maxKey("rafMaxMs", sample.rafMs);
    this.maxKey("frameMaxMs", sample.frameMs);
    this.maxKey("getViewMaxMs", sample.getViewMs);
    this.maxKey("syncMaxMs", sample.syncMs);
    this.maxKey("renderMaxMs", sample.renderMs);
    if (sample.rafMs > 25) this.perf.droppedFrames++;
  }

  recordApplyFrames(batchFrames: number, appliedTicks: number, durationMs: number): void {
    if (!PERF_ENABLED) return;
    this.perf.batchFrames = batchFrames;
    this.perf.appliedTicks = appliedTicks;
    this.perf.applyFramesMs = durationMs;
    this.maxKey("batchMaxFrames", batchFrames);
    this.maxKey("appliedTicksMax", appliedTicks);
    this.maxKey("applyFramesMaxMs", durationMs);
  }

  recordInterpolation(sample: {
    snapshotBuffer: number;
    renderDelayMs: number;
    headroomMs: number;
    playbackRate: number;
    extrapolated: boolean;
  }): void {
    if (!PERF_ENABLED) return;
    this.perf.snapshotBuffer = sample.snapshotBuffer;
    this.perf.renderDelayMs = sample.renderDelayMs;
    this.perf.headroomMs = sample.headroomMs;
    this.perf.playbackRate = sample.playbackRate;
    if (sample.extrapolated) this.perf.extrapolations++;
  }

  recordBufferReset(): void {
    if (PERF_ENABLED) this.perf.bufferResets++;
  }

  recordResyncRequest(): void {
    if (PERF_ENABLED) this.perf.resyncRequests++;
  }

  recordHostSnapshot(durationMs: number, bytes: number): void {
    if (!PERF_ENABLED) return;
    this.perf.hostSnapshotMs = durationMs;
    this.perf.hostSnapshotBytes = bytes;
    this.maxKey("hostSnapshotMaxMs", durationMs);
    this.maxKey("hostSnapshotMaxBytes", bytes);
  }

  report(): string {
    const { perf } = this;
    return [
      `frame ${perf.frameMs.toFixed(1)}ms max ${perf.frameMaxMs.toFixed(1)} | raf ${perf.rafMs.toFixed(1)} max ${perf.rafMaxMs.toFixed(1)} drop ${perf.droppedFrames}`,
      `view ${perf.getViewMs.toFixed(2)}ms | sync ${perf.syncMs.toFixed(2)} max ${perf.syncMaxMs.toFixed(2)} | render ${perf.renderMs.toFixed(2)} max ${perf.renderMaxMs.toFixed(2)}`,
      `apply ${perf.applyFramesMs.toFixed(2)}ms max ${perf.applyFramesMaxMs.toFixed(2)} | batch ${perf.batchFrames}/${perf.batchMaxFrames} | ticks ${perf.appliedTicks}/${perf.appliedTicksMax}`,
      `interp buf ${perf.snapshotBuffer} | delay ${perf.renderDelayMs.toFixed(1)}ms | headroom ${perf.headroomMs.toFixed(1)}ms | rate ${perf.playbackRate.toFixed(3)} | extrap ${perf.extrapolations}`,
      `resync ${perf.resyncRequests} | resets ${perf.bufferResets} | host snap ${perf.hostSnapshotMs.toFixed(2)}ms max ${perf.hostSnapshotMaxMs.toFixed(2)} bytes ${perf.hostSnapshotBytes}/${perf.hostSnapshotMaxBytes}`,
    ].join("\n");
  }
}

const PERF_REFRESH_MS = 250;
const PERF_HISTORY_MAX = 240;

export class PerfHud {
  private readonly history: string[] = [];
  private readonly root = el("div", { id: "yas-perf" });
  private readonly output = el("pre");
  private readonly timer: ReturnType<typeof setInterval>;
  private latestText = "";

  constructor(private readonly monitor: PerfMonitor) {
    this.root.append(
      el("div", { className: "yas-perf-controls" }, [
        this.button("COPY NOW", () => { void navigator.clipboard?.writeText(this.latestText); }),
        this.button("COPY LOG", () => { void navigator.clipboard?.writeText(this.history.join("\n\n")); }),
        this.button("DOWNLOAD", () => this.download()),
      ]),
      this.output,
    );
    document.body.appendChild(this.root);
    this.timer = setInterval(() => this.refresh(), PERF_REFRESH_MS);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.root.remove();
  }

  private button(textContent: string, onClick: () => void): HTMLButtonElement {
    const button = el("button", { type: "button", textContent });
    button.addEventListener("click", onClick);
    return button;
  }

  private refresh(): void {
    this.latestText = this.monitor.report();
    this.history.push(`${new Date().toISOString()}\n${this.latestText}`);
    if (this.history.length > PERF_HISTORY_MAX) this.history.shift();
    this.output.textContent = this.latestText;
  }

  private download(): void {
    const blob = new Blob([this.history.join("\n\n")], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `yas-perf-${new Date().toISOString().replace(/[:.]/g, "-")}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }
}

export const perfMonitor = new PerfMonitor();
