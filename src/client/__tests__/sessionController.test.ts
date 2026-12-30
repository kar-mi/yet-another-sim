import { expect, test } from "bun:test";
import type { ClientMessage, ReplayView, ServerMessage } from "@model/protocol";
import type { ReplayData } from "@model/replay";
import { createWorld } from "../../engine/world";
import { createEmptyRaid } from "../../server/sessionRaid";
import { SessionController, type SessionNet } from "../sessionController";
import type { LobbyMessage } from "../ui/MainMenu";

const ME = "me";
const world = createWorld(createEmptyRaid(), 123);

function lobby(over: Partial<LobbyMessage> = {}): LobbyMessage {
  return {
    type: "lobby", sessionId: "s", raidId: "empty", raidName: "(empty)", phase: "workshop", playbackState: "playing",
    selectedRaidId: "empty", hostParticipantId: ME, slots: [], rngConstraints: {}, rngDecisions: [], waymarkPresetId: null,
    hintsEnabled: false, botPatternOptions: [], botPatternId: null, botsInvincible: false, botsInvisible: false,
    observerCount: 0, maxObservers: 5, observingByYou: false, observerQueuedByYou: false, ...over,
  };
}

class FakeNet {
  participantId: string | null = ME;
  replayView: ReplayView | null = null;
  readonly sent: ClientMessage[] = [];
  private readonly handlers = new Map<string, Set<(message: ServerMessage) => void>>();

  on(type: string, handler: (message: never) => void): () => void {
    const set = this.handlers.get(type) ?? new Set();
    this.handlers.set(type, set.add(handler as (message: ServerMessage) => void));
    return () => set.delete(handler as (message: ServerMessage) => void);
  }

  send(message: ClientMessage): boolean {
    this.sent.push(message);
    return true;
  }

  emit(message: ServerMessage): void {
    if (message.type === "replay") this.replayView = message.view;
    for (const handler of this.handlers.get(message.type) ?? []) handler(message);
  }
}

function setup(over: { lobby?: LobbyMessage | null; yourPlayerId?: string | null; load?: (pull: number) => Promise<ReplayData> } = {}) {
  const net = new FakeNet();
  const session = new SessionController(
    net as unknown as SessionNet,
    "s",
    { world, yourPlayerId: over.yourPlayerId === undefined ? "mt" : over.yourPlayerId, lobby: over.lobby === undefined ? lobby() : over.lobby },
    (_id, pull) => over.load?.(pull) ?? Promise.resolve({ raidId: `raid-${pull}`, world, frames: [] } as unknown as ReplayData),
    () => {},
  );
  return { net, session };
}

const replay = { pull: 2, raidId: "raid-2", world, frames: [] };

test("lobby changes made during a replay are used when returning to the live view", async () => {
  const { net, session } = setup();
  session.beginView();
  session.watchReplay(replay);
  expect(session.beginView().replay).toBe(replay);

  net.emit(lobby({ raidId: "debug/chain-test", selectedRaidId: "debug/chain-test", phase: "raid", playbackState: "stopped", waymarkPresetId: "standard-16", hintsEnabled: true }));
  net.emit({ type: "started", pull: 4, world: { ...world, seed: 999 }, baseTick: 0, yourPlayerId: "ot", tick: 0, frames: [] });
  session.exitReplay();

  expect(session.beginView().replay).toBeNull();
  expect(session.state).toMatchObject({
    raidId: "debug/chain-test", selectedRaidId: "debug/chain-test", phase: "raid", playbackState: "stopped",
    waymarkPresetId: "standard-16", hintsEnabled: true, worldSeed: 999, isHost: true,
  });
  expect(session.yourPlayerId).toBe("ot");
});

test("host status follows lobby and playback messages", () => {
  const { net, session } = setup();
  expect(session.isHost).toBe(true);
  net.emit(lobby({ hostParticipantId: "other" }));
  expect(session.isHost).toBe(false);
  net.emit({ type: "playback", state: "paused", phase: "raid", raidId: "empty", hostParticipantId: ME, rngDecisions: [] });
  expect(session.isHost).toBe(true);
});

test("a session entered before any lobby message is not hosted", () => {
  const { session } = setup({ lobby: null });
  expect(session.isHost).toBe(false);
  expect(session.state.raidId).toBe("empty");
});

test("a follower opens the shared replay and leaves it when the host closes it", async () => {
  const { net, session } = setup({ lobby: lobby({ hostParticipantId: "other" }) });
  const live = session.beginView();
  net.emit({ type: "replay", view: { pull: 3, playing: true, tick: 10 } });
  await live.ended;
  const watched = session.beginView();
  expect(watched.replay?.pull).toBe(3);

  const synced: ReplayView[] = [];
  session.follow(3, view => synced.push(view));
  net.emit({ type: "replay", view: { pull: 3, playing: false, tick: 50 } });
  expect(synced.map(view => view.tick)).toEqual([10, 50]);

  net.emit({ type: "replay", view: null });
  await watched.ended;
  expect(session.beginView().replay).toBeNull();
});

test("a shared replay that finishes loading after a newer one is ignored", async () => {
  const loads = new Map<number, (data: ReplayData) => void>();
  const { net, session } = setup({
    lobby: lobby({ hostParticipantId: "other" }),
    load: pull => new Promise(resolve => loads.set(pull, resolve)),
  });
  const { ended } = session.beginView();
  net.emit({ type: "replay", view: { pull: 1, playing: false, tick: 0 } });
  net.emit({ type: "replay", view: { pull: 2, playing: false, tick: 0 } });
  const data = { raidId: "r", world, frames: [] } as unknown as ReplayData;
  loads.get(2)!(data);
  loads.get(1)!(data);
  await ended;
  expect(session.beginView().replay?.pull).toBe(2);
});

test("leaving releases the seat, and the host also ends the raid", async () => {
  const host = setup();
  const view = host.session.beginView();
  host.session.leave();
  await view.ended;
  host.session.releaseSeat();
  expect(host.session.endReason).toBe("left");
  expect(host.net.sent).toEqual([{ type: "leave" }, { type: "releaseSlot", playerId: "mt" }]);

  const observer = setup({ lobby: lobby({ hostParticipantId: "other" }), yourPlayerId: null });
  observer.session.leave();
  observer.session.releaseSeat();
  expect(observer.net.sent).toEqual([{ type: "releaseObserver" }]);
});

test("an expired session sends nothing and an abandoned raid keeps the seat", () => {
  const expired = setup();
  expired.net.emit({ type: "sessionExpired" });
  expired.session.releaseSeat();
  expect(expired.session.endReason).toBe("expired");
  expect(expired.net.sent).toEqual([]);

  const returned = setup({ lobby: lobby({ hostParticipantId: "other" }) });
  returned.net.emit({ type: "transition", phase: "workshop", reason: "noParticipants" });
  returned.session.releaseSeat();
  expect(returned.session.endReason).toBe("returned");
  expect(returned.net.sent).toEqual([]);
});

test("a disposed session stops reacting to messages", () => {
  const { net, session } = setup();
  session.dispose();
  net.emit(lobby({ hostParticipantId: "other" }));
  expect(session.isHost).toBe(true);
});
