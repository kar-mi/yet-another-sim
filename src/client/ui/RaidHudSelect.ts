import { EMPTY_RAID_ID, type BotPatternOption, type DecisionDescription, type PlaybackState, type RaidCategory, type SessionPhase } from "@model/protocol";
import { RAID_CHANGE_START_DELAY_MS } from "@shared/constants";
import type { NetClient } from "../net";
import { el, svg } from "./dom";
import type { LobbyMessage } from "./MainMenu";
import { RaidPicker } from "./RaidPicker";
import { LoadingOverlay } from "./LoadingOverlay";
import type { HudLayoutManager } from "./HudLayoutManager";
import { armRngConstraints, armWaymark, OptionsModal } from "./OptionsModal";
import { loadRngConstraints } from "../rngPrefs";
import { loadWaymarkPreset } from "../waymarkPrefs";
import type { ReplayReview } from "./ReplayReview";
import { ticksToLabel } from "../replayReviewModel";

export interface RaidHudSession {
  raidId: string;
  selectedRaidId: string;
  isHost: boolean;
  phase: SessionPhase;
  playbackState: PlaybackState;
  worldSeed?: number | null;
  rngConstraints?: Record<string, number>;
  rngDecisions?: DecisionDescription[];
  waymarkPresetId?: string | null;
  hintsEnabled?: boolean;
  botPatternOptions?: BotPatternOption[];
  botPatternId?: string | null;
  botsInvincible?: boolean;
  botsInvisible?: boolean;
}

const PLAYBACK_ICONS = {
  play: "M8 5v14l11-7z",
  pause: "M6 5h4v14H6zM14 5h4v14h-4z",
  stop: "M6 6h12v12H6z",
  restart: "M12 5V1L7 6l5 5V7c3.31 0 6 2.69 6 6s-2.69 6-6 6-6-2.69-6-6H4c0 4.42 3.58 8 8 8s8-3.58 8-8-3.58-8-8-8z",
};

function playbackIcon(icon: keyof typeof PLAYBACK_ICONS): SVGSVGElement {
  const root = svg("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  root.append(svg("path", { d: PLAYBACK_ICONS[icon] }));
  return root;
}

function setButtonLabel(btn: HTMLButtonElement, label: string): void {
  btn.title = label;
  btn.setAttribute("aria-label", label);
}

function parseLabel(label: string): number | null {
  const trimmed = label.trim();
  const match = /^(?:(\d+):)?(\d{1,2})$/.exec(trimmed);
  if (!match) return null;
  const mins = match[1] ? Number(match[1]) : 0;
  const secs = Number(match[2]);
  if (secs >= 60) return null;
  return Math.round((mins * 60 + secs) * 60);
}

export interface ReplayPlayback {
  duration: () => number;
  currentTick: () => number;
  play: () => void;
  pause: () => void;
  restart: () => void;
  seek: (tick: number) => void;
  readOnly?: boolean;
}

export interface RaidHudReplay {
  playback: ReplayPlayback;
  review: ReplayReview;
}

const REPLAY_REFRESH_MS = 100;

class ReplaySeekBar {
  readonly element: HTMLElement;
  private readonly dragHandle = el("div", {
    className: "yas-hud-drag-handle",
    title: "Drag to move",
    attrs: { "aria-hidden": "true" },
  });
  private readonly seek: HTMLInputElement;
  private readonly timeInput: HTMLInputElement;
  private readonly durationLabel: HTMLElement;
  private readonly timer: ReturnType<typeof setInterval>;
  private draggingSeek = false;
  private editingTime = false;

  constructor(
    private readonly replay: RaidHudReplay,
    controls: HTMLElement,
    private readonly hudLayout: HudLayoutManager,
  ) {
    const { playback, review } = replay;
    this.seek = el("input", {
      className: "yas-replay-seek",
      type: "range",
      min: "0",
      max: String(playback.duration()),
      value: "0",
      step: "1",
      ariaLabel: "Replay seek",
      disabled: !!playback.readOnly,
    });
    this.seek.addEventListener("input", () => {
      this.draggingSeek = true;
      playback.seek(Number(this.seek.value));
    });
    this.seek.addEventListener("change", () => { this.draggingSeek = false; });

    this.timeInput = el("input", {
      className: "yas-replay-time",
      type: "text",
      value: "00:00",
      ariaLabel: "Replay timestamp",
      disabled: !!playback.readOnly,
    });
    this.timeInput.addEventListener("focus", () => { this.editingTime = true; });
    this.timeInput.addEventListener("blur", () => { this.editingTime = false; });
    this.timeInput.addEventListener("change", () => {
      const tick = parseLabel(this.timeInput.value);
      if (tick !== null) playback.seek(Math.min(playback.duration(), Math.max(0, tick)));
      this.timeInput.value = ticksToLabel(playback.currentTick());
    });
    this.durationLabel = el("span", {
      className: "yas-replay-duration",
      textContent: `/ ${ticksToLabel(playback.duration())}`,
    });

    this.element = el("div", { id: "yas-replay-seekbar" }, [
      this.dragHandle,
      el("span", { className: "yas-session-label", textContent: "PLAYBACK" }),
      controls,
      this.seek,
      el("div", { className: "yas-replay-time-row" }, [this.timeInput, this.durationLabel]),
    ]);
    if (review.sections) this.element.appendChild(review.sections);
    document.body.appendChild(this.element);
    hudLayout.register("replayseek", this.element, { dragHandle: this.dragHandle });
    this.timer = setInterval(() => this.refresh(), REPLAY_REFRESH_MS);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.hudLayout.unregister("replayseek");
    this.element.remove();
  }

  private refresh(): void {
    const { playback, review } = this.replay;
    const tick = playback.currentTick();
    this.seek.max = String(playback.duration());
    if (!this.draggingSeek) this.seek.value = String(tick);
    if (!this.editingTime) this.timeInput.value = ticksToLabel(tick);
    this.durationLabel.textContent = `/ ${ticksToLabel(playback.duration())}`;
    review.setPosition(tick);
  }
}

class LiveRaidControls {
  private readonly picker: RaidPicker;
  private readonly options: OptionsModal;
  private readonly loading = new LoadingOverlay();
  private readonly element: HTMLElement;

  constructor(
    private readonly net: NetClient,
    private readonly hudLayout: HudLayoutManager,
    categories: RaidCategory[],
    session: RaidHudSession,
    controls: HTMLElement,
    private readonly setupBtn: HTMLButtonElement,
  ) {
    this.picker = new RaidPicker({
      categories,
      initialRaidId: session.selectedRaidId,
      enabled: session.isHost,
      onSelect: raidId => net.send({ type: "setRaid", raidId }),
    });
    this.options = new OptionsModal(net, {
      raidId: session.selectedRaidId,
      currentSeed: session.worldSeed ?? null,
      rngConstraints: session.rngConstraints ?? {},
      rngDecisions: session.rngDecisions ?? [],
      waymarkPresetId: session.waymarkPresetId ?? null,
      hintsEnabled: session.hintsEnabled ?? false,
      botPatternOptions: session.botPatternOptions ?? [],
      botPatternId: session.botPatternId ?? null,
      botsInvincible: session.botsInvincible ?? false,
      botsInvisible: session.botsInvisible ?? false,
      isHost: session.isHost,
    });
    document.querySelector(".yas-resource-cluster")?.appendChild(setupBtn);
    this.element = el("div", { id: "yas-raid-select" }, [
      el("span", { className: "yas-session-label", textContent: "RAID" }),
      el("div", { className: "yas-raid-select-row" }, [this.picker.button]),
      controls,
    ]);
    document.body.appendChild(this.element);
    hudLayout.register("raidselector", this.element);
  }

  openOptions(): void {
    this.options.open();
  }

  showRaidChange(): void {
    this.loading.show(RAID_CHANGE_START_DELAY_MS);
  }

  setDecisions(rngDecisions: DecisionDescription[]): void {
    this.options.update({ rngDecisions });
  }

  setSeed(currentSeed: number): void {
    this.options.update({ currentSeed });
  }

  syncLobby(message: LobbyMessage, isHost: boolean): void {
    this.picker.setRaidId(message.selectedRaidId);
    this.options.update({
      raidId: message.selectedRaidId,
      rngConstraints: message.rngConstraints,
      rngDecisions: message.rngDecisions,
      waymarkPresetId: message.waymarkPresetId,
      hintsEnabled: message.hintsEnabled,
      botPatternOptions: message.botPatternOptions,
      botPatternId: message.botPatternId,
      botsInvincible: message.botsInvincible,
      botsInvisible: message.botsInvisible,
      isHost,
    });
    if (!isHost) return;
    if (JSON.stringify(message.rngConstraints) !== JSON.stringify(loadRngConstraints(message.selectedRaidId))) {
      armRngConstraints(this.net, message.selectedRaidId);
    }
    if (message.waymarkPresetId === null && loadWaymarkPreset(message.selectedRaidId) !== null) {
      armWaymark(this.net, message.selectedRaidId);
    }
  }

  syncHost(isHost: boolean, canChangeRaid: boolean): void {
    this.picker.setEnabled(canChangeRaid);
    this.setupBtn.disabled = !isHost;
    this.options.update({ isHost });
  }

  dispose(): void {
    this.picker.dispose();
    this.options.dispose();
    this.loading.dispose();
    this.setupBtn.remove();
    this.hudLayout.unregister("raidselector");
    this.element.remove();
  }
}

export class RaidHudSelect {
  private readonly playBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;
  private readonly stopBtn: HTMLButtonElement;
  private readonly restartBtn: HTMLButtonElement;
  private readonly live: LiveRaidControls | null;
  private readonly seekBar: ReplaySeekBar | null;
  private readonly playback: ReplayPlayback | null;
  private readonly subscriptions: (() => void)[];
  private isHost: boolean;
  private phase: SessionPhase;
  private lastState: PlaybackState;
  private activeRaidId: string;
  private selectedRaidId: string;

  constructor(
    private readonly net: NetClient,
    hudLayout: HudLayoutManager,
    session: RaidHudSession,
    categories: RaidCategory[],
    replay: RaidHudReplay | null = null,
  ) {
    this.isHost = session.isHost;
    this.phase = session.phase;
    this.lastState = session.playbackState;
    this.activeRaidId = session.raidId;
    this.selectedRaidId = session.selectedRaidId;
    this.playback = replay?.playback ?? null;

    this.playBtn = this.createPlaybackButton("play", "PLAY", () => this.play());
    this.pauseBtn = this.createPlaybackButton("pause", "PAUSE", () => this.playback ? this.playback.pause() : net.send({ type: "pause" }));
    this.stopBtn = this.createPlaybackButton("stop", "STOP", () => net.send({ type: "stop" }));
    this.restartBtn = this.createPlaybackButton("restart", "RESTART", () => this.playback ? this.playback.restart() : net.send({ type: "restart" }));
    const controls = el("div", { className: "yas-playback-controls" }, replay
      ? [this.playBtn, this.pauseBtn, this.restartBtn]
      : [this.playBtn, this.pauseBtn, this.stopBtn, this.restartBtn]);

    if (replay) {
      this.live = null;
      this.seekBar = new ReplaySeekBar(replay, controls, hudLayout);
    } else {
      const setupBtn = this.createButton("RAID SETUP", () => this.openSetup());
      setupBtn.className = "yas-raid-setup-btn";
      this.live = new LiveRaidControls(net, hudLayout, categories, session, controls, setupBtn);
      this.seekBar = null;
    }

    this.subscriptions = [
      net.on("playback", message => {
        this.setHost(message.hostParticipantId);
        this.phase = message.phase;
        this.setActiveRaid(message.raidId);
        this.live?.setDecisions(message.rngDecisions);
        this.syncPlayback(message.state);
      }),
      net.on("lobby", message => {
        this.setHost(message.hostParticipantId);
        this.phase = message.phase;
        this.selectedRaidId = message.selectedRaidId;
        this.setActiveRaid(message.raidId);
        this.live?.syncLobby(message, this.isHost);
        this.syncPlayback(message.playbackState);
      }),
      net.on("started", message => {
        this.live?.setSeed(message.world.seed);
        if (this.isHost) armWaymark(net, this.selectedRaidId);
      }),
    ];
    this.syncPlayback(session.playbackState);
  }

  dispose(): void {
    for (const unsubscribe of this.subscriptions) unsubscribe();
    this.live?.dispose();
    this.seekBar?.dispose();
  }

  private get canControl(): boolean {
    return this.playback ? !this.playback.readOnly : this.isHost;
  }

  private get startsRaid(): boolean {
    return !this.playback && this.phase === "workshop" && this.selectedRaidId !== EMPTY_RAID_ID;
  }

  private createPlaybackButton(icon: keyof typeof PLAYBACK_ICONS, label: string, onClick: () => void): HTMLButtonElement {
    const button = this.createButton(playbackIcon(icon), onClick);
    setButtonLabel(button, label);
    return button;
  }

  private createButton(content: Node | string, onClick: () => void): HTMLButtonElement {
    const button = el("button", { type: "button", disabled: !this.canControl }, [content]);
    button.addEventListener("click", () => {
      button.blur();
      onClick();
    });
    return button;
  }

  private play(): void {
    if (this.playback) this.playback.play();
    else this.net.send({ type: this.startsRaid ? "start" : "play" });
  }

  private openSetup(): void {
    if (this.phase === "raid" && this.lastState !== "stopped") this.net.send({ type: "stop" });
    this.live?.openOptions();
  }

  private setHost(hostParticipantId: string): void {
    this.isHost = !this.playback && this.net.participantId === hostParticipantId;
  }

  private setActiveRaid(raidId: string): void {
    if (raidId === this.activeRaidId) return;
    this.activeRaidId = raidId;
    this.live?.showRaidChange();
  }

  private syncPlayback(state: PlaybackState): void {
    this.lastState = state;
    const { startsRaid, canControl } = this;
    setButtonLabel(this.playBtn, startsRaid || (!this.playback && state === "stopped") ? "START" : "PLAY");
    this.playBtn.disabled = !canControl || (!startsRaid && (state === "playing" || state === "done"));
    this.pauseBtn.disabled = !canControl || state !== "playing";
    this.stopBtn.disabled = !canControl || state === "stopped";
    this.restartBtn.disabled = !canControl;
    this.live?.syncHost(this.isHost, this.isHost && !(this.phase === "raid" && state === "playing"));
  }
}
