import type { RaidDef } from "../engine/schema/raidSchema";
import { EMPTY_RAID_ID, MAX_OBSERVERS, type ClientMessage, type Frame, type LobbySlot, type PlaybackState, type ReplayView, type ServerMessage, type SessionPhase, type SystemEvent, type TransitionReason } from "@model/protocol";
import type { Intent, Intents, World } from "@model/types";
import { logger } from "@shared/logger";
import { isWaymarkPresetId } from "@model/waymarkPresets";
import { describeDecisions, validateRngConstraints } from "../engine/seedSearch";
import { DesyncTracker } from "./desyncTracker";
import { FrameRelay } from "./frameRelay";
import { PendingIntents } from "./pendingIntents";
import { PullLog } from "./pullLog";
import { PullSettings } from "./pullSettings";
import { PullSnapshot } from "./pullSnapshot";
import { SessionConnections, type Broadcast, type Send } from "./sessionConnections";
import { createEmptyRaid, type SessionLog } from "./sessionRaid";
import { SessionRoster } from "./sessionRoster";
import { SharedReplay } from "./sharedReplay";

export const LOBBY_TIMEOUT_MS = 10 * 60 * 1000;
export const EMPTY_LOBBY_TIMEOUT_MS = 90 * 1000;

export interface RelayRoomInitOptions {
  id: string;
  raidId: string;
  raid: RaidDef;
  now?: () => number;
  autoTick?: boolean;
  lobbyTimeoutMs?: number;
  createSessionLog?: (sessionId: string) => SessionLog;
}

export class RelayRoom {
  id = "";
  raidId = "";
  phase: SessionPhase = "setup";
  playback: PlaybackState = "idle";
  hostParticipantId = "";
  world!: World;

  private raid!: RaidDef;
  private settings!: PullSettings;
  private connections!: SessionConnections;
  private relay!: FrameRelay;
  private desync!: DesyncTracker;
  private pullLog!: PullLog;
  private replay!: SharedReplay;
  private readonly roster = new SessionRoster();
  private readonly intents = new PendingIntents();
  private readonly pullSnapshot = new PullSnapshot();
  private readonly workshopRaid = createEmptyRaid();
  private now: () => number = Date.now;
  private lastActivity = 0;
  private lobbyTimeoutMs = LOBBY_TIMEOUT_MS;
  pullEpoch = 0;

  get selectedRaidId(): string {
    return this.settings.raidId;
  }

  get slots(): ReadonlyMap<string, string | null> {
    return this.roster.slots;
  }

  get observers(): ReadonlySet<string> {
    return this.roster.observers;
  }

  get pullRoster(): ReadonlyMap<string, string> {
    return this.roster.pullSlots;
  }

  get pullObservers(): ReadonlySet<string> {
    return this.roster.pullObservers;
  }

  get inputLog(): Frame[] {
    return this.relay.inputLog;
  }

  init(options: RelayRoomInitOptions & { send: Send; broadcast?: Broadcast }): void {
    this.connections = new SessionConnections(options.send, options.broadcast);
    this.id = options.id;
    this.raidId = options.raidId;
    this.raid = options.raid;
    this.settings = new PullSettings(options.raidId, options.raid);
    this.now = options.now ?? Date.now;
    this.lobbyTimeoutMs = options.lobbyTimeoutMs ?? LOBBY_TIMEOUT_MS;
    this.lastActivity = this.now();
    this.desync = new DesyncTracker({ sessionId: this.id, now: this.now, onDesync: participantId => this.resync(participantId) });
    this.pullLog = new PullLog(this.id, options.createSessionLog);
    this.replay = new SharedReplay(this.now);
    this.relay = new FrameRelay({
      now: this.now,
      autoTick: options.autoTick ?? true,
      sessionLog: () => this.pullLog.current,
      buildFrame: () => this.buildFrame(),
      onFrames: (startTick, frames) => this.connections.broadcast({ type: "frames", startTick, frames }, id => this.roster.inPull(id)),
      onCeiling: () => this.endPullDefensively(),
      isRunning: () => this.playback === "playing",
    });

    this.roster.addSlots(options.raid.players.map(player => player.id));
    this.world = this.freshWorld();
    this.resetPull();
  }

  join(clientId: string, participantId: string): void {
    this.touch();
    const { reconnecting } = this.connections.connect(clientId, participantId);
    if (!this.hostParticipantId) this.hostParticipantId = participantId;

    if (reconnecting && this.phase === "raid" && this.leavePull(participantId)) {
      const hostChanged = participantId === this.hostParticipantId && this.handOffHost();
      if (this.pullIsAbandoned()) {
        this.endRaidToWorkshop("noParticipants");
      } else {
        this.broadcastLobby();
        if (hostChanged) this.broadcastHostChange();
      }
    }

    if (!reconnecting) this.broadcastSystem({ kind: "joined", connected: this.connections.size });
    this.sendLobby(participantId);
    this.sendReplay(participantId);
    logger.info("session", "client joined", { session: this.id, participantId, clients: this.connections.size });
  }

  handle(participantId: string, message: Exclude<ClientMessage, { type: "join" | "setRaid" | "setBotPattern" }>): void {
    if (!this.connections.has(participantId)) return;
    this.touch();
    switch (message.type) {
      case "claimSlot":
        this.claimSlot(participantId, message.playerId);
        return;
      case "releaseSlot":
        this.releaseSlot(participantId, message.playerId);
        return;
      case "claimObserver":
        this.claimObserver(participantId);
        return;
      case "releaseObserver":
        this.releaseObserver(participantId);
        return;
      case "enterWorkshop":
        this.enterWorkshop(participantId);
        return;
      case "start":
        this.start(participantId);
        return;
      case "play":
        this.play(participantId);
        return;
      case "pause":
        this.pause(participantId);
        return;
      case "stop":
        this.stop(participantId);
        return;
      case "leave":
        this.leave(participantId);
        return;
      case "restart":
        this.restart(participantId);
        return;
      case "setRngConstraints":
        this.applyRngConstraints(participantId, message.constraints);
        return;
      case "setWaymarkPreset":
        this.setWaymarkPreset(participantId, message.presetId);
        return;
      case "setHintsEnabled":
        this.setHintsEnabled(participantId, message.enabled);
        return;
      case "setBotsInvincible":
        this.setBotsInvincible(participantId, message.enabled);
        return;
      case "setBotsInvisible":
        this.setBotsInvisible(participantId, message.enabled);
        return;
      case "intent":
        this.setIntent(participantId, message.intent);
        return;
      case "simEnded":
        this.simEnded(participantId, message.pull, message.tick);
        return;
      case "worldHash":
        this.reportWorldHash(participantId, message.pull, message.tick, message.hash);
        return;
      case "snapshot":
        this.acceptSnapshot(participantId, message.pull, message.formatVersion, message.tick, message.world);
        return;
      case "setReplay":
        this.setReplay(participantId, message.view);
        return;
    }
  }

  setRaid(participantId: string, raidId: string, raid: RaidDef): void {
    if (!this.connections.has(participantId)) return;
    this.touch();
    if (!this.requireHost(participantId, "change the raid")) return;
    if (this.phase === "raid" && this.playback === "playing") {
      this.sendError(participantId, "Stop or pause before changing raid");
      return;
    }
    if (raidId === this.selectedRaidId) return;

    this.settings.selectRaid(raidId, raid);
    if (raidId !== EMPTY_RAID_ID) this.broadcastSystem({ kind: "raidSelected", raidName: raid.name });

    if (this.phase === "setup" || raidId === EMPTY_RAID_ID) {
      this.raidId = raidId;
      this.raid = raid;
      this.world = this.freshWorld();
      this.broadcastLobby();
      logger.info("session", "raid selected", { session: this.id, raid: this.selectedRaidId });
      return;
    }

    this.relay.stop();
    this.pullLog.close();
    this.phase = "raid";
    this.loadPull(raidId, raid, "stopped");
    this.broadcastLobby();
    this.broadcastStarted();
    this.broadcastPlayback();
    logger.info("session", "raid selected", { session: this.id, raid: this.selectedRaidId });
  }

  enterWorkshop(participantId: string): void {
    if (!this.requireHost(participantId, "open the lobby")) return;
    if (this.phase === "workshop") return;
    if (this.phase === "raid" && this.playback === "playing") {
      this.sendError(participantId, "Stop the raid before opening the lobby");
      return;
    }

    this.pullLog.close();
    this.phase = "workshop";
    this.loadPull(EMPTY_RAID_ID, this.workshopRaid, "playing");
    this.relay.start();
    this.broadcastLobby();
    this.broadcastStarted();
    this.broadcastPlayback();
    logger.info("session", "workshop opened", { session: this.id });
  }

  play(participantId: string): void {
    if (!this.requireHost(participantId, "play")) return;
    if (this.phase === "setup") {
      this.sendError(participantId, "Open the lobby before playing");
      return;
    }
    if (this.playback === "playing") return;
    if (this.playback === "done") {
      this.sendError(participantId, "Cannot play after session ends");
      return;
    }

    const wasStopped = this.playback === "stopped";
    this.playback = "playing";
    if (wasStopped) this.openPullLog();
    this.relay.start();
    if (wasStopped) {
      this.broadcastLobby();
      this.broadcastStarted();
    }
    this.broadcastPlayback();
    logger.info("session", "resumed", { session: this.id, raid: this.raidId });
  }

  pause(participantId: string): void {
    if (!this.requireHost(participantId, "pause")) return;
    if (this.playback !== "playing") return;

    this.relay.flush();
    this.playback = "paused";
    this.relay.stop();
    this.broadcastPlayback();
    logger.info("session", "paused", { session: this.id, raid: this.raidId });
  }

  stop(participantId: string): void {
    if (!this.requireHost(participantId, "stop")) return;
    if (this.phase === "setup") return;

    this.relay.stop();
    this.pullLog.close();
    this.loadPull(this.raidId, this.raid, "stopped");
    this.broadcastLobby();
    this.broadcastStarted();
    this.broadcastPlayback();
    logger.info("session", "raid stopped", { session: this.id, raid: this.raidId });
  }

  setReplay(participantId: string, view: ReplayView | null): void {
    if (!this.requireHost(participantId, "control replays")) return;
    if (this.replay.opens(view) && this.phase !== "setup" && this.playback !== "stopped") this.stop(participantId);
    this.replay.set(view);
    this.broadcastAll(this.replay.message());
  }

  sendReplay(participantId: string): void {
    this.sendTo(participantId, this.replay.message());
  }

  private clearReplay(): void {
    if (!this.replay.clear().changed) return;
    this.broadcastAll(this.replay.message());
  }

  leave(participantId: string): void {
    if (!this.requireHost(participantId, "leave to the lobby")) return;
    this.clearReplay();
    if (this.phase === "raid") {
      this.endRaidToWorkshop(null, participantId);
      logger.info("session", "host returned to setup", { session: this.id, raid: this.raidId });
    }
  }

  restart(participantId: string): void {
    if (!this.requireHost(participantId, "restart")) return;
    if (this.phase === "setup") {
      this.sendError(participantId, "Open the lobby before restarting");
      return;
    }

    this.relay.stop();
    this.pullLog.close();
    this.loadPull(this.raidId, this.raid, "playing");
    this.openPullLog();
    this.relay.start();
    this.broadcastPlayback();
    this.broadcastLobby();
    this.broadcastStarted();
    logger.info("session", "raid restarted", { session: this.id, raid: this.raidId });
  }

  disconnectClient(clientId: string): boolean {
    const participantId = this.connections.disconnect(clientId);
    if (participantId === null) return false;

    this.touch();
    logger.info("session", "client disconnected", { session: this.id, participantId, clients: this.connections.size });
    this.broadcastSystem({ kind: "left", connected: this.connections.size });

    this.roster.releaseSeats(participantId);
    this.leavePull(participantId);

    const hostChanged = this.hostParticipantId === participantId && this.handOffHost();

    this.applySlotControlsToWorld();
    if (this.connections.size === 0) {
      this.dispose();
      return true;
    }

    if (this.phase === "raid" && this.pullIsAbandoned()) {
      this.endRaidToWorkshop("noParticipants");
      if (hostChanged) this.clearReplay();
      return false;
    }

    this.broadcastLobby();
    if (hostChanged) this.broadcastHostChange();
    return false;
  }

  private handOffHost(): boolean {
    const previous = this.hostParticipantId;
    this.hostParticipantId = this.successorHost();
    if (this.hostParticipantId !== previous) {
      logger.info("session", "host handed off", { session: this.id, from: previous, to: this.hostParticipantId });
      this.broadcastSystem({ kind: "hostChanged", hostParticipantId: this.hostParticipantId });
    }
    return this.hostParticipantId !== previous;
  }

  private successorHost(): string {
    const inPull = this.roster.pullParticipants().find(id => this.connections.has(id));
    if (inPull !== undefined) return inPull;
    if (this.connections.has(this.hostParticipantId)) return this.hostParticipantId;
    return this.connections.participantIds().next().value ?? "";
  }

  private broadcastHostChange(): void {
    this.broadcastPlayback();
    this.clearReplay();
  }

  claimSlot(participantId: string, playerId: string): void {
    if (!this.slots.has(playerId)) {
      this.sendError(participantId, "Unknown player slot");
      return;
    }
    if (this.observers.has(participantId)) {
      this.sendError(participantId, "Leave observer mode before claiming a slot");
      return;
    }

    const ownedSlot = this.roster.playerFor(participantId);
    if (ownedSlot === playerId) {
      this.sendLobby(participantId);
      return;
    }
    if (ownedSlot) {
      this.sendError(participantId, "You already claimed a slot");
      return;
    }

    const ownerId = this.slots.get(playerId);
    if (ownerId && ownerId !== participantId) {
      this.sendError(participantId, "Slot is already claimed");
      return;
    }

    this.roster.slots.set(playerId, participantId);
    this.broadcastSystem({ kind: "slotClaimed", playerId });
    if (this.pullIsLive()) {
      this.broadcastLobby();
      return;
    }

    this.roster.pullSlots.set(playerId, participantId);
    this.applySlotControlsToWorld();
    this.broadcastLobby();
    if (this.phase === "workshop" || this.playback === "stopped") {
      this.sendTo(participantId, this.startedMessage(playerId));
    }
  }

  releaseSlot(participantId: string, playerId: string): void {
    if (this.slots.get(playerId) !== participantId) {
      this.sendError(participantId, "You do not own that slot");
      return;
    }

    this.roster.slots.set(playerId, null);
    this.leavePull(participantId);
    this.broadcastSystem({ kind: "slotReleased", playerId });
    this.broadcastLobby();
  }

  claimObserver(participantId: string): void {
    if (this.roster.playerFor(participantId)) {
      this.sendError(participantId, "Release your slot before observing");
      return;
    }
    if (this.observers.has(participantId)) {
      this.sendLobby(participantId);
      return;
    }
    if (this.observers.size >= MAX_OBSERVERS) {
      this.sendError(participantId, "Observer seats are full");
      return;
    }

    this.roster.observers.add(participantId);
    if (this.pullIsLive()) {
      this.broadcastLobby();
      return;
    }

    this.roster.pullObservers.add(participantId);
    this.broadcastLobby();
    if (this.phase === "workshop") this.sendTo(participantId, this.startedMessage(null));
  }

  releaseObserver(participantId: string): void {
    if (!this.roster.observers.delete(participantId)) return;
    this.roster.pullObservers.delete(participantId);
    this.broadcastLobby();
  }

  start(participantId: string): void {
    if (!this.requireHost(participantId, "start")) return;
    if (this.phase !== "workshop") {
      this.sendError(participantId, this.phase === "setup" ? "Open the lobby before starting" : "Session already started");
      return;
    }
    if (this.selectedRaidId === EMPTY_RAID_ID) {
      this.sendError(participantId, "Select a raid before starting");
      return;
    }
    if (!this.roster.hasClaimedSlot() && !this.observers.has(participantId)) {
      this.sendError(participantId, "Claim a slot or observer seat before starting");
      return;
    }

    this.relay.stop();
    this.pullLog.close();
    this.phase = "raid";
    this.loadPull(this.selectedRaidId, this.settings.raid, "playing");
    this.openPullLog();
    this.broadcastLobby();
    this.broadcastStarted();
    this.broadcastPlayback();
    this.relay.start();
    logger.info("session", "raid started", { session: this.id, raid: this.raidId });
  }

  setIntent(participantId: string, intent: Intent): void {
    if (this.playback !== "playing") return;
    const playerId = this.roster.pullPlayerFor(participantId);
    if (!playerId) return;
    this.intents.merge(playerId, intent);
  }

  setBotsInvincible(participantId: string, enabled: boolean): void {
    if (!this.requireHost(participantId, "change bot invincibility")) return;

    this.settings.botsInvincible = enabled;
    this.applyBotsInvincible();
    this.broadcastLobby();
  }

  setBotsInvisible(participantId: string, enabled: boolean): void {
    if (!this.requireHost(participantId, "change bot invisibility")) return;

    this.settings.botsInvisible = enabled;
    if (this.inputLog.length === 0) this.world = { ...this.world, botsInvisible: enabled };
    this.broadcastLobby();
  }

  setWaymarkPreset(participantId: string, presetId: string | null): void {
    if (!this.requireHost(participantId, "set the waymark preset")) return;
    if (presetId !== null && !isWaymarkPresetId(presetId)) {
      this.sendError(participantId, "Unknown waymark preset");
      return;
    }

    if (!this.settings.setWaymarkPreset(presetId).changed) return;
    this.refreshFrozenWorld();
    this.broadcastLobby();
  }

  setHintsEnabled(participantId: string, enabled: boolean): void {
    if (!this.requireHost(participantId, "change hints")) return;

    if (!this.settings.setHintsEnabled(enabled).changed) return;
    this.refreshFrozenWorld();
    this.broadcastLobby();
  }

  setBotPattern(participantId: string, patternId: string, raid: RaidDef): void {
    if (!this.connections.has(participantId)) return;
    if (!this.requireHost(participantId, "set the bot pattern")) return;
    if (!this.settings.setBotPattern(patternId, raid)) {
      this.sendError(participantId, "Unknown bot pattern");
      return;
    }

    if (this.phase === "raid") this.raid = raid;
    this.refreshFrozenWorld();
    this.broadcastLobby();
  }

  private refreshFrozenWorld(): void {
    if (this.phase === "setup" || this.playback === "playing" || this.pullIsLive()) return;
    this.world = this.freshWorld();
    this.resetPull();
    this.applyBotsInvincible();
    this.broadcastStarted();
  }

  private applyRngConstraints(participantId: string, constraints: Record<string, number>): void {
    if (!this.requireHost(participantId, "set RNG constraints")) return;
    const validated = validateRngConstraints(this.settings.raid, constraints);
    if (validated === null) {
      this.sendTo(participantId, { type: "rngConstraintsResult", ok: false });
      return;
    }
    if (!this.settings.setRngConstraints(validated).changed) {
      this.sendTo(participantId, { type: "rngConstraintsResult", ok: true });
      return;
    }
    this.refreshFrozenWorld();
    this.sendTo(participantId, { type: "rngConstraintsResult", ok: true });
    this.broadcastLobby();
  }

  step(broadcast = true): void {
    if (this.playback !== "playing") return;
    this.relay.produceFrame();
    if (broadcast) this.relay.flush();
  }

  private buildFrame(): Frame {
    const intents: Intents = {};
    for (const playerId of this.pullRoster.keys()) intents[playerId] = this.intents.take(playerId);
    return { intents, botsInvincible: this.settings.botsInvincible, botsInvisible: this.settings.botsInvisible };
  }

  private loadPull(raidId: string, raid: RaidDef, playback: PlaybackState): void {
    this.raidId = raidId;
    this.raid = raid;
    this.playback = playback;
    this.intents.clear();
    this.roster.freezeForPull();
    this.world = this.freshWorld();
    this.resetPull();
    this.applyBotsInvincible();
  }

  private leavePull(participantId: string): boolean {
    const playerId = this.roster.pullPlayerFor(participantId);
    if (playerId) this.intents.drop(playerId);
    const left = this.roster.leavePull(participantId);
    if (left) this.applySlotControlsToWorld();
    return left;
  }

  private pullIsLive(): boolean {
    return this.phase === "raid" && (this.playback === "playing" || this.playback === "paused");
  }

  private pullIsAbandoned(): boolean {
    return !this.roster.pullParticipants().some(id => this.connections.has(id));
  }

  private endRaidToWorkshop(reason: TransitionReason | null, exclude?: string): void {
    this.relay.stop();
    this.pullLog.close();
    this.phase = "workshop";
    this.loadPull(EMPTY_RAID_ID, this.workshopRaid, "playing");
    this.relay.start();

    if (reason) this.broadcastAll({ type: "transition", phase: "workshop", reason });
    this.broadcastLobby();
    this.broadcastStarted(exclude);
    this.broadcastPlayback();
    logger.info("session", "raid ended to workshop", { session: this.id, reason });
  }

  private resetPull(): void {
    this.pullEpoch++;
    this.pullSnapshot.reset();
    this.relay.reset(this.world.duration, this.phase === "workshop" ? 0 : undefined);
    this.desync.reset();
  }

  private openPullLog(): void {
    this.pullLog.close();
    if (this.phase === "raid") this.pullLog.open(this.raidId, this.world);
  }

  private acceptSnapshot(participantId: string, pull: number, formatVersion: number, tick: number, world: unknown): void {
    if (!this.isPullAuthority(participantId, pull)) return;
    const error = this.pullSnapshot.accept(formatVersion, tick, world, this.inputLog.length, this.playback === "playing");
    if (error) this.sendError(participantId, error);
  }

  private startedMessage(playerId: string | null): ServerMessage {
    return this.pullSnapshot.startedMessage(this.pullEpoch, this.world, this.inputLog, playerId);
  }

  simEnded(participantId: string, pull: number, tick: number): void {
    if (!this.requireHost(participantId, "end the session")) return;
    if (this.playback !== "playing" || !this.isPullAuthority(participantId, pull) || tick > this.inputLog.length) return;
    this.relay.flush();
    this.playback = "done";
    this.relay.stop();
    this.pullLog.close();
    this.broadcastPlayback();
    logger.info("session", "sim ended", { session: this.id, raid: this.raidId, tick, ticks: this.inputLog.length });
  }

  private endPullDefensively(): void {
    this.relay.flush();
    this.playback = "done";
    this.relay.stop();
    this.pullLog.close();
    this.broadcastPlayback();
    if (this.phase === "workshop") {
      logger.info("session", "workshop reached its duration", { session: this.id, ticks: this.inputLog.length });
    } else {
      logger.warn("session", "pull hit tick ceiling without simEnded", { session: this.id, ticks: this.inputLog.length });
    }
  }

  reportWorldHash(participantId: string, pull: number, tick: number, hash: number): void {
    if (pull !== this.pullEpoch || !this.roster.inPull(participantId) || tick > this.inputLog.length) return;
    this.desync.report(participantId, tick, hash, participantId === this.hostParticipantId);
  }

  private isPullAuthority(participantId: string, pull: number): boolean {
    return participantId === this.hostParticipantId && pull === this.pullEpoch && this.roster.inPull(participantId);
  }

  private resync(participantId: string): void {
    if (this.pullObservers.has(participantId)) {
      this.sendTo(participantId, this.startedMessage(null));
      return;
    }
    const playerId = this.roster.pullPlayerFor(participantId);
    if (playerId) this.sendTo(participantId, this.startedMessage(playerId));
  }

  isExpired(now = this.now()): boolean {
    if (this.playback === "playing") return false;
    const timeout = this.isUnusedSetup() ? Math.min(EMPTY_LOBBY_TIMEOUT_MS, this.lobbyTimeoutMs) : this.lobbyTimeoutMs;
    return now - this.lastActivity >= timeout;
  }

  private isUnusedSetup(): boolean {
    return this.phase === "setup" && !this.roster.hasClaimedSlot();
  }

  dispose(): void {
    this.relay.stop();
    this.pullLog.close();
  }

  touch(): void {
    this.lastActivity = this.now();
  }

  private freshWorld(): World {
    return this.settings.buildWorld(this.raid, id => this.roster.isHumanInPull(id));
  }

  private applySlotControlsToWorld(): void {
    if (this.inputLog.length > 0) return;
    this.world = this.settings.withSlotControls(this.world, id => this.roster.isHumanInPull(id));
  }

  private applyBotsInvincible(): void {
    if (this.inputLog.length > 0) return;
    this.world = this.settings.withBotInvincibility(this.world);
  }

  private lobbyFor(participantId: string): ServerMessage {
    const slots: LobbySlot[] = this.world.players.map(player => {
      const ownerId = this.slots.get(player.id) ?? null;
      const rostered = this.pullRoster.get(player.id) === participantId;
      return {
        playerId: player.id,
        role: player.role,
        control: player.control,
        claimed: ownerId !== null,
        claimedByYou: ownerId === participantId && rostered,
        queuedByYou: ownerId === participantId && !rostered,
      };
    });

    return {
      type: "lobby",
      sessionId: this.id,
      raidId: this.raidId,
      raidName: this.raid.name,
      phase: this.phase,
      playbackState: this.playback,
      hostParticipantId: this.hostParticipantId,
      slots,
      ...this.settings.lobbyFields(),
      observerCount: this.observers.size,
      maxObservers: MAX_OBSERVERS,
      observingByYou: this.pullObservers.has(participantId),
      observerQueuedByYou: this.observers.has(participantId) && !this.pullObservers.has(participantId),
    };
  }

  sendLobby(participantId: string): void {
    this.sendTo(participantId, this.lobbyFor(participantId));
  }

  private broadcastLobby(): void {
    for (const participantId of this.connections.participantIds()) this.sendLobby(participantId);
  }

  private broadcastPlayback(): void {
    this.broadcastAll({ type: "playback", state: this.playback, phase: this.phase, raidId: this.raidId, hostParticipantId: this.hostParticipantId, rngDecisions: describeDecisions(this.settings.raid) });
  }

  private broadcastStarted(exclude?: string): void {
    for (const participantId of this.connections.participantIds()) {
      if (participantId === exclude) continue;
      if (this.pullObservers.has(participantId)) {
        this.sendTo(participantId, this.startedMessage(null));
        continue;
      }
      const playerId = this.roster.pullPlayerFor(participantId);
      if (playerId) this.sendTo(participantId, this.startedMessage(playerId));
    }
  }

  private broadcastAll(message: ServerMessage): void {
    this.connections.broadcast(message);
  }

  private broadcastSystem(event: SystemEvent): void {
    this.broadcastAll({ type: "system", at: this.now(), event });
  }

  private sendTo(participantId: string, message: ServerMessage): void {
    this.connections.sendTo(participantId, message);
  }

  private requireHost(participantId: string, action: string): boolean {
    if (participantId === this.hostParticipantId) return true;
    this.sendError(participantId, `Only the host can ${action}`);
    return false;
  }

  private sendError(participantId: string, message: string): void {
    logger.warn("session", "rejected", { session: this.id, participantId, reason: message });
    this.sendTo(participantId, { type: "error", message });
  }
}
