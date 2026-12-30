import { BabylonRenderer } from "./render/BabylonRenderer";
import type { InputController } from "./input";
import { NetLoop } from "./loop";
import type { Settings } from "./settings";
import { NetClient } from "./net";
import { participantIdentity } from "./participant";
import { PERF_ENABLED, PerfHud, perfMonitor } from "./perfMetrics";
import { ReplayTransport } from "./replayTransport";
import { collectReplayInsights } from "./replayInsights";
import { systemText } from "./chatModel";
import type { SessionController } from "./sessionController";
import type { GuidedTour } from "./ui/GuidedTour";
import type { HudLayoutManager } from "./ui/HudLayoutManager";
import { loadRaidCategories } from "./ui/MainMenu";
import { RaidHudSelect, type ReplayPlayback } from "./ui/RaidHudSelect";
import type { LoadedReplay } from "./ui/ReplayBrowser";
import { ReplayReview } from "./ui/ReplayReview";
import type { SettingsPanel } from "./ui/SettingsPanel";
import type { PlaybackState } from "@model/protocol";
import type { World } from "@model/types";

const PING_INTERVAL_MS = 2000;
const SEEK_SHARE_DELAY_MS = 150;

export interface ViewContext {
  canvas: HTMLCanvasElement;
  sessionId: string;
  input: InputController;
  hudLayout: HudLayoutManager;
  tour: GuidedTour;
  settingsPanel: SettingsPanel;
  onSettingsChange: (settings: Partial<Settings>) => void;
}

export interface SessionView {
  start(): Promise<void>;
  dispose(): void;
}

class ViewRuntime {
  private readonly loop: NetLoop;
  private readonly perfHud: PerfHud | null;
  private readonly pingTimer: ReturnType<typeof setInterval>;
  private readonly offSystem: () => void;

  constructor(
    private readonly input: InputController,
    renderer: BabylonRenderer,
    net: NetClient,
    private readonly raidSelect: RaidHudSelect,
    readOnly: boolean,
  ) {
    input.attach();
    this.perfHud = PERF_ENABLED ? new PerfHud(perfMonitor) : null;
    this.loop = new NetLoop(renderer, net, input, readOnly);
    this.loop.start();
    this.pingTimer = setInterval(() => net.ping(ms => renderer.setPing(ms)), PING_INTERVAL_MS);
    this.offSystem = net.on("system", message => renderer.addSystemMessage(message.at, systemText(message.event, net.participantId)));
  }

  dispose(): void {
    this.offSystem();
    clearInterval(this.pingTimer);
    this.loop.dispose();
    this.perfHud?.dispose();
    this.input.detach();
    this.raidSelect.dispose();
  }
}

function prepareRenderer(context: ViewContext, renderer: BabylonRenderer, playbackState: PlaybackState): void {
  context.settingsPanel.attachRenderer(renderer);
  context.settingsPanel.applyToRenderer();
  renderer.setPlaybackState(playbackState);
  context.settingsPanel.updateController();
}

export class LiveView implements SessionView {
  private readonly renderer: BabylonRenderer;
  private runtime: ViewRuntime | null = null;
  private offBotsInvisible: () => void = () => {};

  constructor(
    private readonly context: ViewContext,
    private readonly net: NetClient,
    private readonly session: SessionController,
    private readonly world: World,
  ) {
    this.renderer = new BabylonRenderer(context.canvas, context.onSettingsChange, position => {
      net.send({ type: "debugPosition", ...position });
    }, context.hudLayout, context.input);
  }

  async start(): Promise<void> {
    const { context, net, renderer, session } = this;
    renderer.init(this.world, context.sessionId, session.yourPlayerId);
    this.offBotsInvisible = net.on("lobby", message => renderer.setBotsInvisible(message.botsInvisible));
    prepareRenderer(context, renderer, session.state.playbackState);
    const categories = await loadRaidCategories().catch(() => []);
    const raidSelect = new RaidHudSelect(net, context.hudLayout, session.state, categories);
    this.runtime = new ViewRuntime(context.input, renderer, net, raidSelect, false);
    context.tour.enterSimulator({ isHost: session.isHost, hasReplayButton: session.isHost, hudLayout: context.hudLayout });
  }

  dispose(): void {
    this.context.tour.leaveSimulator();
    this.offBotsInvisible();
    this.runtime?.dispose();
    this.renderer.dispose();
    this.context.settingsPanel.detachRenderer();
  }
}

export class ReplayView implements SessionView {
  private readonly renderer: BabylonRenderer;
  private readonly transport: ReplayTransport;
  private readonly net: NetClient;
  private readonly follower: boolean;
  private review: ReplayReview | null = null;
  private runtime: ViewRuntime | null = null;
  private shareTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly context: ViewContext,
    private readonly session: SessionController,
    private readonly replay: LoadedReplay,
  ) {
    this.follower = !session.isHost;
    this.transport = new ReplayTransport(replay);
    this.net = new NetClient(this.transport);
    this.renderer = new BabylonRenderer(context.canvas, context.onSettingsChange, () => {}, context.hudLayout, context.input);
  }

  async start(): Promise<void> {
    const { context, net, renderer, replay, session, transport } = this;
    await net.open();
    net.send({ type: "join", sessionId: context.sessionId, raidId: replay.raidId, participantId: participantIdentity.id });

    renderer.init(replay.world, context.sessionId);
    const playback = this.createPlayback();
    const review = new ReplayReview(collectReplayInsights(replay), {
      duration: playback.duration,
      currentTick: playback.currentTick,
      pause: playback.pause,
      seek: playback.seek,
      spectate: playerId => renderer.setSpectateTarget(playerId),
      canSeek: !this.follower,
    }, context.hudLayout);
    this.review = review;
    context.hudLayout.setGroupSuppressed("hotbar", true);
    prepareRenderer(context, renderer, "paused");
    const raidSelect = new RaidHudSelect(net, context.hudLayout, {
      raidId: replay.raidId,
      selectedRaidId: replay.raidId,
      isHost: false,
      phase: "raid",
      playbackState: "paused",
    }, [], { playback, review });
    this.runtime = new ViewRuntime(context.input, renderer, net, raidSelect, true);
    if (this.follower) session.follow(replay.pull, view => transport.sync(view));
  }

  dispose(): void {
    this.clearShareTimer();
    this.session.unfollow();
    this.review?.dispose();
    this.context.hudLayout.setGroupSuppressed("hotbar", false);
    this.runtime?.dispose();
    this.net.close();
    this.renderer.dispose();
    this.context.settingsPanel.detachRenderer();
  }

  private createPlayback(): ReplayPlayback {
    const { transport } = this;
    const position = { duration: () => transport.duration(), currentTick: () => transport.currentTick() };
    if (this.follower) {
      return { ...position, play: () => {}, pause: () => {}, restart: () => {}, seek: () => {}, readOnly: true };
    }
    return {
      ...position,
      play: () => { transport.play(); this.share(); },
      pause: () => { transport.pause(); this.share(); },
      restart: () => { transport.restart(); this.share(); },
      seek: tick => {
        transport.seek(tick);
        this.shareTimer ??= setTimeout(() => this.share(), SEEK_SHARE_DELAY_MS);
      },
      readOnly: false,
    };
  }

  private share(): void {
    this.clearShareTimer();
    this.session.shareReplay({
      pull: this.replay.pull,
      playing: this.transport.isPlaying(),
      tick: this.transport.currentTick(),
    });
  }

  private clearShareTimer(): void {
    if (this.shareTimer) clearTimeout(this.shareTimer);
    this.shareTimer = null;
  }
}
