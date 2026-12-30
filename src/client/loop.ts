import type { Renderer } from "./render/Renderer";
import type { InputController } from "./input";
import type { NetClient } from "./net";
import type { Intent } from "@model/types";
import { perfMonitor } from "./perfMetrics";
import { TICK_MS } from "@shared/constants";

function hasOneShotIntent(intent: Intent): boolean {
  return !!(
    intent.jump
    || intent.sprint
    || intent.antiKnockback
    || intent.provoke
    || intent.cycleTarget
    || intent.toggleInvincibility
    || intent.toggleCooldowns
  );
}

function sameContinuousIntent(a: Intent, b: Intent): boolean {
  return a.move.x === b.move.x
    && a.move.z === b.move.z
    && a.facing === b.facing;
}

export class NetLoop {
  private lastTime = 0;
  private lastSentIntent: Intent | null = null;
  private lastSentAt = -Infinity;
  private pendingJump = false;
  private pendingSprint = false;
  private rafId = 0;
  private subscriptions: (() => void)[] = [];

  constructor(
    private readonly renderer: Renderer,
    private readonly net: NetClient,
    private readonly input: InputController,
    private readonly readOnly = false,
  ) {}

  start(): void {
    this.lastTime = performance.now();
    this.subscriptions = [
      this.net.on("joined", this.resetIntentCache),
      this.net.on("lobby", this.resetIntentCache),
      this.net.on("started", this.resetIntentCache),
      this.net.on("playback", message => {
        this.resetIntentCache();
        this.renderer.setPlaybackState(message.state);
      }),
    ];
    this.input.setOneShotSink(this.readOnly ? null : this.sendIntentNow);
    this.rafId = requestAnimationFrame(this.frame);
  }

  dispose(): void {
    this.input.setOneShotSink(null);
    cancelAnimationFrame(this.rafId);
    for (const unsubscribe of this.subscriptions) unsubscribe();
    this.subscriptions = [];
  }

  private readonly resetIntentCache = (): void => {
    this.lastSentIntent = null;
  };

  private readonly sendIntentNow = (): void => {
    const intent = this.input.getIntent(this.renderer.getCameraYaw(), 0, this.renderer.getPanButtons());
    this.sendIntent(intent);
    if (intent.jump) this.pendingJump = true;
    if (intent.sprint) this.pendingSprint = true;
  };

  private sendIntent(intent: Intent): void {
    if (this.readOnly) return;
    const now = performance.now();
    const oneShot = hasOneShotIntent(intent);
    if (!oneShot && this.lastSentIntent && sameContinuousIntent(intent, this.lastSentIntent)) return;
    if (!oneShot && now - this.lastSentAt < TICK_MS) return;
    if (this.net.send({ type: "intent", intent })) {
      this.lastSentIntent = intent;
      this.lastSentAt = now;
    }
  }

  private readonly frame = (now: number): void => {
    const { renderer, input } = this;
    const frameStart = performance.now();
    const elapsed = Math.min((now - this.lastTime) / 1000, 0.1);
    const rafMs = now - this.lastTime;
    this.lastTime = now;

    const intent = input.getIntent(renderer.getCameraYaw(), elapsed, renderer.getPanButtons());
    this.sendIntent(intent);
    renderer.rotateCameraYaw(input.getKeyboardCameraPan());

    const predictIntent = this.pendingJump || this.pendingSprint
      ? { ...intent, jump: intent.jump || this.pendingJump, sprint: intent.sprint || this.pendingSprint }
      : intent;
    this.pendingJump = false;
    this.pendingSprint = false;

    const rs = input.getRightStick();
    renderer.applyControllerPan(rs.x, rs.y, elapsed);
    const getViewStart = performance.now();
    const view = this.net.getRenderView(now, { intent: predictIntent, dt: elapsed });
    const getViewMs = performance.now() - getViewStart;
    let syncMs = 0;
    if (view) {
      const syncStart = performance.now();
      renderer.sync(view);
      syncMs = performance.now() - syncStart;
    }
    const renderStart = performance.now();
    renderer.render();
    const renderMs = performance.now() - renderStart;
    perfMonitor.recordLoop({
      rafMs,
      frameMs: performance.now() - frameStart,
      getViewMs,
      syncMs,
      renderMs,
    });
    this.rafId = requestAnimationFrame(this.frame);
  };
}
