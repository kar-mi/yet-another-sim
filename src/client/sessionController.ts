import { EMPTY_RAID_ID, type ReplayView } from "@model/protocol";
import type { ReplayData } from "@model/replay";
import type { World } from "@model/types";
import { logger } from "@shared/logger";
import type { NetClient } from "./net";
import type { LobbyMessage, SessionEntry } from "./ui/MainMenu";
import type { LoadedReplay } from "./ui/ReplayBrowser";
import type { RaidHudSession } from "./ui/RaidHudSelect";

export type SessionNet = Pick<NetClient, "on" | "send" | "participantId" | "replayView">;
export type SessionState = Required<RaidHudSession>;
export type SessionEnd = "left" | "expired" | "returned";

interface FollowedReplay {
  pull: number;
  sync: (view: ReplayView) => void;
}

const UNKNOWN_LOBBY: Omit<SessionState, "isHost" | "worldSeed"> = {
  raidId: EMPTY_RAID_ID,
  selectedRaidId: EMPTY_RAID_ID,
  phase: "workshop",
  playbackState: "playing",
  rngConstraints: {},
  rngDecisions: [],
  waymarkPresetId: null,
  hintsEnabled: false,
  botPatternOptions: [],
  botPatternId: null,
  botsInvincible: false,
  botsInvisible: false,
};

function lobbyState(message: LobbyMessage): Omit<SessionState, "isHost" | "worldSeed"> {
  return {
    raidId: message.raidId,
    selectedRaidId: message.selectedRaidId,
    phase: message.phase,
    playbackState: message.playbackState,
    rngConstraints: message.rngConstraints,
    rngDecisions: message.rngDecisions,
    waymarkPresetId: message.waymarkPresetId,
    hintsEnabled: message.hintsEnabled,
    botPatternOptions: message.botPatternOptions,
    botPatternId: message.botPatternId,
    botsInvincible: message.botsInvincible,
    botsInvisible: message.botsInvisible,
  };
}

export class SessionController {
  readonly entryWorld: World;
  private current: SessionState;
  private playerId: string | null;
  private ended: SessionEnd | null = null;
  private watching = false;
  private pendingReplay: LoadedReplay | null = null;
  private followed: FollowedReplay | null = null;
  private loadGeneration = 0;
  private resolveView: (() => void) | null = null;
  private readonly subscriptions: (() => void)[];

  constructor(
    private readonly net: SessionNet,
    private readonly sessionId: string,
    entry: SessionEntry,
    private readonly loadReplay: (sessionId: string, pull: number) => Promise<ReplayData>,
    private readonly onChange: () => void,
  ) {
    this.entryWorld = entry.world;
    this.playerId = entry.yourPlayerId;
    this.current = {
      ...(entry.lobby ? lobbyState(entry.lobby) : UNKNOWN_LOBBY),
      isHost: entry.lobby !== null && this.isParticipant(entry.lobby.hostParticipantId),
      worldSeed: entry.world.seed,
    };
    this.subscriptions = [
      net.on("sessionExpired", () => this.end("expired")),
      net.on("lobby", message => this.update({ ...lobbyState(message), isHost: this.isParticipant(message.hostParticipantId) })),
      net.on("playback", message => this.update({
        isHost: this.isParticipant(message.hostParticipantId),
        phase: message.phase,
        playbackState: message.state,
        raidId: message.raidId,
        rngDecisions: message.rngDecisions,
      })),
      net.on("started", message => {
        this.playerId = message.yourPlayerId;
        this.update({ worldSeed: message.world.seed });
      }),
      net.on("transition", () => this.end("returned")),
      net.on("replay", message => this.followReplay(message.view)),
    ];
    this.followReplay(net.replayView);
  }

  get state(): Readonly<SessionState> {
    return this.current;
  }

  get yourPlayerId(): string | null {
    return this.playerId;
  }

  get isHost(): boolean {
    return this.current.isHost;
  }

  get inReplay(): boolean {
    return this.watching;
  }

  get endReason(): SessionEnd | null {
    return this.ended;
  }

  beginView(): { replay: LoadedReplay | null; ended: Promise<void> } {
    const replay = this.pendingReplay;
    this.pendingReplay = null;
    this.watching = replay !== null;
    const ended = new Promise<void>(resolve => { this.resolveView = resolve; });
    this.onChange();
    return { replay, ended };
  }

  leave(): void {
    this.end("left");
  }

  watchReplay(replay: LoadedReplay): void {
    this.pendingReplay = replay;
    this.net.send({ type: "setReplay", view: { pull: replay.pull, playing: false, tick: 0 } });
    this.endView();
  }

  exitReplay(): void {
    if (!this.watching) return;
    this.net.send({ type: "setReplay", view: null });
    this.endView();
  }

  shareReplay(view: ReplayView): void {
    this.net.send({ type: "setReplay", view });
  }

  follow(pull: number, sync: (view: ReplayView) => void): void {
    this.followed = { pull, sync };
    if (this.net.replayView?.pull === pull) sync(this.net.replayView);
  }

  unfollow(): void {
    this.followed = null;
  }

  dispose(): void {
    this.loadGeneration += 1;
    for (const unsubscribe of this.subscriptions) unsubscribe();
  }

  releaseSeat(): void {
    if (this.ended === "expired") return;
    if (this.isHost) this.net.send({ type: "leave" });
    if (this.ended === "returned") return;
    this.net.send(this.playerId ? { type: "releaseSlot", playerId: this.playerId } : { type: "releaseObserver" });
  }

  private isParticipant(participantId: string): boolean {
    return this.net.participantId !== null && this.net.participantId === participantId;
  }

  private update(next: Partial<SessionState>): void {
    this.current = { ...this.current, ...next };
    this.onChange();
  }

  private end(reason: SessionEnd): void {
    if (this.ended === null || this.ended === "left" || reason === "expired") this.ended = reason;
    this.endView();
  }

  private endView(): void {
    const resolve = this.resolveView;
    this.resolveView = null;
    resolve?.();
  }

  private followReplay(view: ReplayView | null): void {
    if (this.isHost) return;
    if (view === null) {
      this.loadGeneration += 1;
      if (this.watching) this.endView();
      return;
    }
    if (this.followed?.pull === view.pull) {
      this.followed.sync(view);
      return;
    }
    const token = ++this.loadGeneration;
    this.loadReplay(this.sessionId, view.pull).then(loaded => {
      if (token !== this.loadGeneration || this.ended !== null) return;
      this.pendingReplay = { pull: view.pull, raidId: loaded.raidId, world: loaded.world, frames: loaded.frames };
      this.endView();
    }, error => {
      if (token === this.loadGeneration) logger.error("net", "failed to load shared replay", { pull: view.pull, err: error });
    });
  }
}
