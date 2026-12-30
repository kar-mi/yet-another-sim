import { TICK_DT } from "@shared/constants";
import type { Frame } from "@model/protocol";
import { metrics } from "./metrics";
import type { SessionLog } from "./sessionRaid";

const MAX_CATCHUP_SECONDS = 0.25;
const POLL_MS = 5;
const PULL_GRACE_SECONDS = 30;

export class RelayScheduler {
  private readonly relays = new Set<FrameRelay>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private maxBroadcastBatch = 0;

  add(relay: FrameRelay): void {
    this.relays.add(relay);
    this.timer ??= setInterval(() => this.runDueTicks(), POLL_MS);
  }

  remove(relay: FrameRelay): void {
    this.relays.delete(relay);
    if (this.relays.size > 0 || !this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  recordBroadcast(batchSize: number): void {
    metrics.framesBroadcast.inc(batchSize);
    metrics.frameBroadcastBatchLast.set(batchSize);
    if (batchSize > this.maxBroadcastBatch) {
      this.maxBroadcastBatch = batchSize;
      metrics.frameBroadcastBatchMax.set(batchSize);
    }
    if (batchSize > 1) metrics.relayCatchupBatchesTotal.inc();
  }

  snapshot(): { activeRelays: number; running: boolean } {
    return { activeRelays: this.relays.size, running: this.timer !== null };
  }

  private runDueTicks(): void {
    for (const relay of [...this.relays]) {
      if (this.relays.has(relay)) relay.runDueTicks();
    }
  }
}

const sharedScheduler = new RelayScheduler();

export interface FrameRelayOptions {
  now: () => number;
  autoTick: boolean;
  sessionLog: () => SessionLog | null;
  buildFrame: () => Frame;
  onFrames: (startTick: number, frames: Frame[]) => void;
  onCeiling: () => void;
  isRunning: () => boolean;
  scheduler?: RelayScheduler;
}

export class FrameRelay {
  readonly inputLog: Frame[] = [];

  private frameBatch: Frame[] = [];
  private tickAccumulator = 0;
  private lastTickAt = 0;
  private maxPullTicks = Infinity;

  private readonly now: () => number;
  private readonly autoTick: boolean;
  private readonly sessionLog: () => SessionLog | null;
  private readonly buildFrame: () => Frame;
  private readonly onFrames: (startTick: number, frames: Frame[]) => void;
  private readonly onCeiling: () => void;
  private readonly isRunning: () => boolean;
  private readonly scheduler: RelayScheduler;

  constructor(options: FrameRelayOptions) {
    this.now = options.now;
    this.autoTick = options.autoTick;
    this.sessionLog = options.sessionLog;
    this.buildFrame = options.buildFrame;
    this.onFrames = options.onFrames;
    this.onCeiling = options.onCeiling;
    this.isRunning = options.isRunning;
    this.scheduler = options.scheduler ?? sharedScheduler;
  }

  get tick(): number {
    return this.inputLog.length;
  }

  reset(durationSeconds: number, graceSeconds = PULL_GRACE_SECONDS): void {
    this.inputLog.length = 0;
    this.frameBatch = [];
    this.tickAccumulator = 0;
    this.maxPullTicks = Math.ceil((durationSeconds + graceSeconds) / TICK_DT);
  }

  produceFrame(): void {
    const frame = this.buildFrame();
    this.inputLog.push(frame);
    this.frameBatch.push(frame);
    this.sessionLog()?.frame(this.inputLog.length - 1, [frame]);
    if (this.inputLog.length >= this.maxPullTicks) this.onCeiling();
  }

  flush(): void {
    if (this.frameBatch.length === 0) return;
    const startTick = this.inputLog.length - this.frameBatch.length;
    const batchSize = this.frameBatch.length;
    this.onFrames(startTick, this.frameBatch);
    this.scheduler.recordBroadcast(batchSize);
    this.frameBatch = [];
  }

  start(): void {
    if (!this.autoTick) return;
    this.lastTickAt = this.now();
    this.tickAccumulator = 0;
    this.scheduler.add(this);
  }

  stop(): void {
    this.scheduler.remove(this);
  }

  runDueTicks(): void {
    if (!this.isRunning()) return;

    const now = this.now();
    const rawElapsed = (now - this.lastTickAt) / 1000;
    const elapsed = Math.min(rawElapsed, MAX_CATCHUP_SECONDS);
    if (rawElapsed > MAX_CATCHUP_SECONDS) metrics.catchupExhausted.inc();
    metrics.relayTickDriftSeconds.set(Math.max(0, elapsed - TICK_DT));
    this.lastTickAt = now;
    this.tickAccumulator += Math.max(0, elapsed);

    while (this.tickAccumulator >= TICK_DT && this.isRunning()) {
      this.produceFrame();
      this.tickAccumulator -= TICK_DT;
    }

    this.flush();
  }
}
