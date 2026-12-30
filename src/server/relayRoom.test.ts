import { expect, test } from "bun:test";
import { applyBotPatterns, loadBotPatterns, loadRaid } from "../engine/schema/raidLoader";
import { baseRaid, roster } from "../engine/__tests__/helpers";
import { ClientMessageSchema, EMPTY_RAID_ID, MAX_OBSERVERS } from "@model/protocol";
import type { PlaybackState, ServerMessage } from "@model/protocol";
import { SNAPSHOT_FORMAT_VERSION } from "@model/replay";
import { WAYMARK_PRESETS } from "@model/waymarkPresets";
import { capacitySnapshot, EMPTY_LOBBY_TIMEOUT_MS, LOBBY_TIMEOUT_MS, RelayRoom } from "./relayRoom";
import { createEmptyRaid, loadSessionRaid, type SessionLog } from "./sessionRaid";
import { worldHash } from "@model/worldHash";
import { describeDecisions } from "../engine/seedSearch";
import { preRollRaid } from "../engine/preRoll";
import { SimulationReplica } from "../client/simulationReplica";

const sessionArena = { zones: [{ kind: "circle" as const, center: [0, 0] as [number, number], radius: 30 }] };

function testRaid() {
  return loadRaid({
    ...baseRaid,
    name: "Session Test",
    arena: sessionArena,
    duration: 30,
    players: roster({
      mt: { spawn: [0, 0] },
      h1: { spawn: [0, 0], pattern: [{ t: 0, pos: [5, 0] }] },
    }),
  });
}

function alternateRaid() {
  return loadRaid({ ...baseRaid, name: "Alternate Test", arena: sessionArena, duration: 30, players: roster() });
}

function botPatternOptionsRaid() {
  return loadRaid({
    ...baseRaid,
    name: "Bot Pattern Options Test",
    arena: sessionArena,
    duration: 30,
    players: roster(),
    botPatternOptions: [
      { id: "default", name: "Default", file: "does-not-matter" },
      { id: "alt", name: "Alt", file: "does-not-matter-2" },
    ],
  });
}

function rngRaid() {
  return loadRaid({
    ...baseRaid,
    name: "RNG Test",
    arena: sessionArena,
    duration: 30,
    players: roster(),
    optionals: {
      rngLabels: {
        "plant-swap": { label: "Arrow groups", options: ["Support same arrow", "DPS same arrow"] },
      },
      combinations: {
        plant: {
          rng: true,
          g1: { members: ["mt", "ot", "h1", "h2"], combos: [["up", "up"]] },
          g2: { members: ["r1", "r2", "m1", "m2"], combos: [["down", "down"]] },
        },
      },
    },
  });
}

function makeSession(options: { now?: () => number; lobbyTimeoutMs?: number; createSessionLog?: (sessionId: string) => SessionLog } = {}) {
  const sent: Array<{ clientId: string; message: ServerMessage }> = [];
  const session = new RelayRoom();
  session.init({
    id: "test-room",
    raidId: "test-raid",
    raid: testRaid(),
    send: (clientId, message) => sent.push({ clientId, message }),
    autoTick: false,
    now: options.now,
    lobbyTimeoutMs: options.lobbyTimeoutMs,
    createSessionLog: options.createSessionLog,
  });
  return { session, sent };
}

function makeLogFactory() {
  const logs: Array<{ id: string; headers: unknown[]; frames: unknown[]; closed: boolean }> = [];
  return {
    logs,
    createSessionLog(id: string): SessionLog {
      const log = { id, headers: [] as unknown[], frames: [] as unknown[], closed: false };
      logs.push(log);
      return {
        header(raidId, world): void {
          log.headers.push({ raidId, world });
        },
        frame(startTick, frames): void {
          log.frames.push({ startTick, frames });
        },
        close(): void {
          log.closed = true;
        },
      };
    },
  };
}

function makeDefaultLobbySession() {
  const sent: Array<{ clientId: string; message: ServerMessage }> = [];
  const session = new RelayRoom();
  session.init({
    id: "default-room",
    raidId: EMPTY_RAID_ID,
    raid: createEmptyRaid(),
    send: (clientId, message) => sent.push({ clientId, message }),
    autoTick: false,
  });
  return { session, sent };
}

test("empty lobby does not create replay logs or consume a pull number", () => {
  const logFactory = makeLogFactory();
  const sent: Array<{ clientId: string; message: ServerMessage }> = [];
  const session = new RelayRoom();
  session.init({
    id: "empty-log-test",
    raidId: EMPTY_RAID_ID,
    raid: createEmptyRaid(),
    send: (clientId, message) => sent.push({ clientId, message }),
    autoTick: false,
    createSessionLog: logFactory.createSessionLog,
  });
  session.join("c1", "c1");
  session.claimObserver("c1");
  session.enterWorkshop("c1");
  session.stop("c1");
  session.play("c1");

  expect(logFactory.logs).toHaveLength(0);

  session.setRaid("c1", "test-raid", testRaid());
  session.enterWorkshop("c1");
  session.start("c1");
  expect(logFactory.logs.map(log => log.id)).toEqual(["empty-log-test-pull-1"]);
});

test("client can claim only one slot", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");

  session.claimSlot("c1", "mt");
  session.claimSlot("c1", "ot");

  expect(session.slots.get("mt")).toBe("c1");
  expect(session.slots.get("ot")).toBeNull();
  expect(sent.some(entry => entry.message.type === "error" && entry.message.message === "You already claimed a slot")).toBe(true);
});

test("start assigns the claimed slot to a human and leaves others as clock-spot bots", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "ot");
  session.enterWorkshop("c1");
  session.start("c1");

  expect(session.world.players).toHaveLength(8);
  expect(session.world.players.find(player => player.id === "ot")?.control).toBe("human");
  expect(session.world.players.find(player => player.id === "mt")?.control).toBe("bot");

  const bot = session.world.players.find(player => player.id === "h2");
  expect(bot?.control).toBe("bot");
  expect(bot?.pos).toEqual({ x: 8, z: 0 });
});

test("replay log is opened per pull and records frames", () => {
  const logFactory = makeLogFactory();
  const { session } = makeSession({ createSessionLog: logFactory.createSessionLog });
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  expect(logFactory.logs).toHaveLength(1);
  expect(logFactory.logs[0].id).toBe("test-room-pull-1");
  expect(logFactory.logs[0].headers).toHaveLength(1);
  expect(logFactory.logs[0].frames).toHaveLength(1);
  expect(logFactory.logs[0].closed).toBe(false);
});

test("pause and play keep the same replay log", () => {
  const logFactory = makeLogFactory();
  const { session } = makeSession({ createSessionLog: logFactory.createSessionLog });
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.enterWorkshop("c1");
  session.start("c1");
  session.pause("c1");
  session.play("c1");
  session.step(false);

  expect(logFactory.logs).toHaveLength(1);
  expect(logFactory.logs[0].closed).toBe(false);
  expect(logFactory.logs[0].frames).toHaveLength(1);
});

test("stop closes the active replay log", () => {
  const logFactory = makeLogFactory();
  const { session } = makeSession({ createSessionLog: logFactory.createSessionLog });
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");

  expect(logFactory.logs).toHaveLength(1);
  expect(logFactory.logs[0].closed).toBe(true);
});

test("restart starts a new replay log", () => {
  const logFactory = makeLogFactory();
  const { session } = makeSession({ createSessionLog: logFactory.createSessionLog });
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.enterWorkshop("c1");
  session.start("c1");
  session.restart("c1");
  session.step(false);

  expect(logFactory.logs.map(log => log.id)).toEqual(["test-room-pull-1", "test-room-pull-2"]);
  expect(logFactory.logs[0].closed).toBe(true);
  expect(logFactory.logs[1].closed).toBe(false);
  expect(logFactory.logs[1].headers).toHaveLength(1);
  expect(logFactory.logs[1].frames).toHaveLength(1);
});

test("setRaid closes the previous replay log and waits for START to open the next", () => {
  const logFactory = makeLogFactory();
  const { session } = makeSession({ createSessionLog: logFactory.createSessionLog });
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.enterWorkshop("c1");
  session.start("c1");
  session.pause("c1");
  session.setRaid("c1", "alternate", alternateRaid());

  expect(logFactory.logs.map(log => log.id)).toEqual(["test-room-pull-1"]);
  expect(logFactory.logs[0].closed).toBe(true);
  session.play("c1");
  expect(logFactory.logs.map(log => log.id)).toEqual(["test-room-pull-1", "test-room-pull-2"]);
  expect(logFactory.logs[1].closed).toBe(false);
  expect(logFactory.logs[1].headers).toHaveLength(1);
});

test("simEnded and dispose close replay logs", () => {
  const endedFactory = makeLogFactory();
  const ended = makeSession({ createSessionLog: endedFactory.createSessionLog });
  ended.session.join("c1", "c1");
  ended.session.claimSlot("c1", "mt");
  ended.session.enterWorkshop("c1");
  ended.session.start("c1");
  ended.session.simEnded("c1", ended.session.pullEpoch, 0);

  expect(endedFactory.logs[0].closed).toBe(true);

  const disposedFactory = makeLogFactory();
  const disposed = makeSession({ createSessionLog: disposedFactory.createSessionLog });
  disposed.session.join("c1", "c1");
  disposed.session.claimSlot("c1", "mt");
  disposed.session.enterWorkshop("c1");
  disposed.session.start("c1");
  disposed.session.dispose();

  expect(disposedFactory.logs[0].closed).toBe(true);
});

test("unclaimed clients do not enter the game on start", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "started" && entry.message.yourPlayerId === "mt")).toBe(true);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started")).toBe(false);
});

test("late joiner reserves a slot without entering the running session", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.join("c2", "c2");
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started")).toBe(false);

  session.claimSlot("c2", "ot");
  expect(session.slots.get("ot")).toBe("c2");
  expect(session.pullRoster.has("ot")).toBe(false);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started")).toBe(false);
  const lobby = [...sent].reverse().find(entry => entry.clientId === "c2" && entry.message.type === "lobby")?.message;
  expect(lobby?.type === "lobby" && lobby.slots.find(slot => slot.playerId === "ot")).toMatchObject({
    claimed: true,
    claimedByYou: false,
    queuedByYou: true,
    control: "bot",
  });
});

test("workshop remains joinable while running", () => {
  const { session, sent } = makeDefaultLobbySession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");

  session.join("c2", "c2");
  session.claimSlot("c2", "ot");

  expect(session.raidId).toBe(EMPTY_RAID_ID);
  expect(session.phase).toBe("workshop");
  expect(session.playback).toBe("playing");
  expect(session.slots.get("ot")).toBe("c2");
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started" && entry.message.yourPlayerId === "ot")).toBe(true);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Wait for the next pull to join")).toBe(false);
});

test("workshop observers can enter while running", () => {
  const { session, sent } = makeDefaultLobbySession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");

  session.join("c2", "c2");
  session.claimObserver("c2");

  expect(session.observers.has("c2")).toBe(true);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started" && entry.message.yourPlayerId === null)).toBe(true);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Wait for the next pull to join")).toBe(false);
});

test("client queues while paused and is not admitted when the same pull resumes", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);
  const pausedTime = session.world.time;

  session.pause("c1");
  session.releaseSlot("c1", "mt");
  session.claimSlot("c1", "mt");

  expect(session.playback).toBe("paused");
  expect(session.world.time).toBe(pausedTime);
  expect(session.slots.get("mt")).toBe("c1");
  expect(session.pullRoster.has("mt")).toBe(false);
  const startedBeforePlay = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;

  session.play("c1");

  expect(session.pullRoster.has("mt")).toBe(false);
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBeforePlay);
});

test("host can resume a paused session", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.pause("c1");

  session.play("c1");

  expect(session.playback).toBe("playing");
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "playback" && entry.message.state === "playing")).toBe(true);
});

test("client can reclaim and enter a stopped session", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  session.stop("c1");
  const startedBeforeClaim = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;
  session.releaseSlot("c1", "mt");
  session.claimSlot("c1", "mt");

  expect(session.playback).toBe("stopped");
  expect(session.world.time).toBe(0);
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBeforeClaim + 1);
});

test("new client can claim and enter a stopped session", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");
  session.join("c2", "c2");
  const sentBeforeClaim = sent.length;

  session.claimSlot("c2", "ot");

  const messages = sent.slice(sentBeforeClaim).filter(entry => entry.clientId === "c2");
  const lobbyIndex = messages.findIndex(entry => entry.message.type === "lobby");
  const startedIndex = messages.findIndex(entry => entry.message.type === "started");
  expect(lobbyIndex).toBeGreaterThanOrEqual(0);
  expect(lobbyIndex).toBeLessThan(startedIndex);
  expect(messages[startedIndex]?.message).toMatchObject({ type: "started", baseTick: 0, tick: 0, frames: [], yourPlayerId: "ot" });
});

test("stop promotes queued players and observers before sending a fresh tick-zero world", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);
  session.join("c2", "c2");
  session.join("c3", "c3");
  session.claimSlot("c2", "ot");
  session.claimObserver("c3");
  const sentBeforeStop = sent.length;

  session.stop("c1");

  expect(session.slots.get("ot")).toBe("c2");
  expect(session.observers.has("c3")).toBe(true);
  expect(session.world.players.find(player => player.id === "ot")?.control).toBe("human");
  const c2Messages = sent.slice(sentBeforeStop).filter(entry => entry.clientId === "c2");
  const lobbyIndex = c2Messages.findIndex(entry => entry.message.type === "lobby" && entry.message.playbackState === "stopped");
  const startedIndex = c2Messages.findIndex(entry => entry.message.type === "started");
  expect(lobbyIndex).toBeGreaterThanOrEqual(0);
  expect(lobbyIndex).toBeLessThan(startedIndex);
  expect(c2Messages[startedIndex]?.message).toMatchObject({ type: "started", baseTick: 0, tick: 0, frames: [], yourPlayerId: "ot" });
  expect(sent.slice(sentBeforeStop).some(entry => entry.clientId === "c3" && entry.message.type === "started" && entry.message.yourPlayerId === null)).toBe(true);
});

test("queued slot reservations are exclusive, cancellable, and released on disconnect", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.join("c2", "c2");
  session.join("c3", "c3");

  session.claimSlot("c2", "ot");
  session.claimSlot("c3", "ot");
  expect(sent.some(entry => entry.clientId === "c3" && entry.message.type === "error" && entry.message.message === "Slot is already claimed")).toBe(true);

  session.releaseSlot("c2", "ot");
  session.claimSlot("c3", "ot");
  let lobby = [...sent].reverse().find(entry => entry.clientId === "c3" && entry.message.type === "lobby")?.message;
  expect(lobby?.type === "lobby" && lobby.slots.find(slot => slot.playerId === "ot")?.queuedByYou).toBe(true);

  session.disconnectClient("c3");
  lobby = [...sent].reverse().find(entry => entry.clientId === "c1" && entry.message.type === "lobby")?.message;
  expect(lobby?.type === "lobby" && lobby.slots.find(slot => slot.playerId === "ot")?.claimed).toBe(false);
});

test("restart promotes queued users without replaying the previous pull", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);
  session.join("c2", "c2");
  session.claimSlot("c2", "ot");
  const sentBeforeRestart = sent.length;

  session.restart("c1");

  expect(session.slots.get("ot")).toBe("c2");
  expect(session.inputLog).toHaveLength(0);
  const c2Messages = sent.slice(sentBeforeRestart).filter(entry => entry.clientId === "c2");
  const lobbyIndex = c2Messages.findIndex(entry => entry.message.type === "lobby" && entry.message.playbackState === "playing");
  const startedIndex = c2Messages.findIndex(entry => entry.message.type === "started");
  expect(lobbyIndex).toBeGreaterThanOrEqual(0);
  expect(lobbyIndex).toBeLessThan(startedIndex);
  expect(c2Messages[startedIndex]?.message).toMatchObject({ type: "started", baseTick: 0, tick: 0, frames: [], yourPlayerId: "ot" });
});

test("host leaving to setup ends the raid to the workshop without bouncing the host", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.join("c2", "c2");
  session.claimObserver("c2");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  const hostStartedBefore = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;
  const otherStartedBefore = sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length;

  session.leave("c1");

  expect(session.phase).toBe("workshop");
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length).toBe(hostStartedBefore);
  expect(sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length).toBe(otherStartedBefore + 1);

  session.releaseSlot("c1", "mt");
  expect(session.slots.get("mt")).toBeNull();
  expect(sent.some(entry => entry.message.type === "error" && entry.message.message === "You do not own that slot")).toBe(false);
});

test("host can start again from a stopped lobby re-entry", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");
  session.releaseSlot("c1", "mt");
  session.claimObserver("c1");
  const startedBeforePlay = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;
  const sentBeforePlay = sent.length;

  session.play("c1");

  expect(session.playback).toBe("playing");
  expect(session.world.time).toBe(0);
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBeforePlay + 1);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "started" && entry.message.yourPlayerId === null)).toBe(true);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "playback" && entry.message.state === "playing")).toBe(true);

  const fromPlay = sent.slice(sentBeforePlay).filter(entry => entry.clientId === "c1");
  const lobbyRunningIndex = fromPlay.findIndex(entry => entry.message.type === "lobby" && entry.message.playbackState === "playing");
  const startedIndex = fromPlay.findIndex(entry => entry.message.type === "started");
  expect(lobbyRunningIndex).toBeGreaterThanOrEqual(0);
  expect(lobbyRunningIndex).toBeLessThan(startedIndex);
});

test("observers reserve a seat without entering running sessions", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.claimObserver("c2");

  expect(session.pullObservers.has("c2")).toBe(false);
  expect([...session.slots.values()].filter(ownerId => ownerId !== null)).toHaveLength(1);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started")).toBe(false);
  const lobby = [...sent].reverse().find(entry => entry.clientId === "c2" && entry.message.type === "lobby")?.message;
  expect(lobby).toMatchObject({ type: "lobby", observerCount: 1, observingByYou: false, observerQueuedByYou: true });
});

test("host can start as an observer without claiming a player slot", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimObserver("c1");

  session.enterWorkshop("c1");
  session.start("c1");

  expect(session.playback).toBe("playing");
  expect([...session.slots.values()].every(ownerId => ownerId === null)).toBe(true);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "started" && entry.message.yourPlayerId === null)).toBe(true);
});

test("observer seats are capped at five", () => {
  const { session, sent } = makeSession();
  for (let i = 1; i <= MAX_OBSERVERS + 1; i++) {
    const clientId = `c${i}`;
    session.join(clientId, clientId);
    session.claimObserver(clientId);
  }

  expect(session.observers.size).toBe(MAX_OBSERVERS);
  expect(sent.some(entry => entry.clientId === `c${MAX_OBSERVERS + 1}` && entry.message.type === "error" && entry.message.message === "Observer seats are full")).toBe(true);
});

test("observers must leave observer mode before claiming a player slot", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimObserver("c1");

  session.claimSlot("c1", "mt");

  expect(session.observers.has("c1")).toBe(true);
  expect(session.slots.get("mt")).toBeNull();
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "error" && entry.message.message === "Leave observer mode before claiming a slot")).toBe(true);
});

test("relayed frames carry only human intents; bots are derived client-side", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setIntent("c1", { move: { x: 1, z: 0 } });
  session.step();

  expect(session.inputLog).toHaveLength(1);
  const frame = session.inputLog[0];
  expect(frame.intents.mt?.move).toEqual({ x: 1, z: 0 });
  expect(frame.intents.ot).toBeUndefined();
  expect(frame.intents.h1).toBeUndefined();

  const framesMsg = sent.find(entry => entry.clientId === "c1" && entry.message.type === "frames");
  expect(framesMsg?.message).toMatchObject({ type: "frames", startTick: 0 });
});

test("host can toggle bot invincibility without changing humans", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setBotsInvincible("c1", true);

  expect(session.world.players.find(player => player.id === "mt")?.invincible).toBe(false);
  expect(session.world.players.filter(player => player.control === "bot").every(player => player.invincible)).toBe(true);

  session.step(false);
  expect(session.world.players.filter(player => player.control === "bot").every(player => player.invincible)).toBe(true);

  session.restart("c1");
  expect(session.world.players.filter(player => player.control === "bot").every(player => player.invincible)).toBe(true);

  session.setBotsInvincible("c1", false);
  expect(session.world.players.some(player => player.control === "bot" && player.invincible)).toBe(false);
});

test("host can toggle bot invisibility and it rides every frame", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setBotsInvisible("c1", true);
  expect(session.world.botsInvisible).toBe(true);

  session.step(false);
  expect(session.inputLog.at(-1)?.botsInvisible).toBe(true);

  session.restart("c1");
  expect(session.world.botsInvisible).toBe(true);

  const latestLobby = [...sent].reverse().find(entry => entry.message.type === "lobby")?.message;
  if (latestLobby?.type !== "lobby") throw new Error("expected lobby");
  expect(latestLobby.botsInvisible).toBe(true);
  expect(latestLobby.botsInvincible).toBe(false);
});

test("non-host cannot toggle bot invisibility", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setBotsInvisible("c2", true);

  expect(session.world.botsInvisible).toBe(false);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can change bot invisibility")).toBe(true);
});

test("RNG constraints persist while every restart gets a fresh seed", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "rng", rngRaid());
  session.claimSlot("c1", "mt");

  session.handle("c1", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });
  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.rngConstraints["plant-swap"] === 1)).toBe(true);

  session.enterWorkshop("c1");
  session.start("c1");
  const firstSeed = session.world.seed;
  expect(preRollRaid(rngRaid(), firstSeed, { "plant-swap": 1 }).decisions["plant-swap"]).toBe(1);

  session.restart("c1");
  expect(session.world.seed).not.toBe(firstSeed);
  expect(preRollRaid(rngRaid(), session.world.seed, { "plant-swap": 1 }).decisions["plant-swap"]).toBe(1);
});

test("lobby includes server-derived rng decisions", () => {
  const raid = rngRaid();
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "rng", raid);

  const lobby = [...sent].reverse().find(entry => entry.clientId === "c1" && entry.message.type === "lobby")?.message;
  expect(lobby).toMatchObject({ type: "lobby", rngDecisions: describeDecisions(raid) });
});

test("playback includes server-derived rng decisions", () => {
  const raid = rngRaid();
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "rng", raid);
  session.claimSlot("c1", "mt");

  session.enterWorkshop("c1");
  session.start("c1");
  session.pause("c1");

  const playback = [...sent].reverse().find(entry => entry.clientId === "c1" && entry.message.type === "playback")?.message;
  expect(playback).toMatchObject({ type: "playback", rngDecisions: describeDecisions(raid) });
});

test("RNG constraints are host-only, clearable, and reset by raid change", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");

  session.setRaid("c1", "rng", rngRaid());
  session.handle("c2", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can set RNG constraints")).toBe(true);

  session.handle("c1", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });
  session.handle("c1", { type: "setRngConstraints", constraints: {} });
  expect(sent.some(entry => entry.message.type === "lobby" && Object.keys(entry.message.rngConstraints).length === 0)).toBe(true);

  session.handle("c1", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });
  session.setRaid("c1", "alternate", alternateRaid());
  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.raidId === "alternate" && Object.keys(entry.message.rngConstraints).length === 0)).toBe(true);
});

test("waymark preset override is host-only and applied to the world on start", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");

  session.handle("c2", { type: "setWaymarkPreset", presetId: "standard-16" });
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can set the waymark preset")).toBe(true);

  session.handle("c1", { type: "setWaymarkPreset", presetId: "bogus" });
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "error" && entry.message.message === "Unknown waymark preset")).toBe(true);

  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });
  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.waymarkPresetId === "standard-16")).toBe(true);

  session.enterWorkshop("c1");
  session.start("c1");
  expect(session.world.waymarks).toEqual(WAYMARK_PRESETS.find(preset => preset.id === "standard-16")!.marks);
});

test("waymark preset applies instantly to a stopped pull's frozen world", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");
  const startedBefore = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;

  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });

  expect(session.world.waymarks).toEqual(WAYMARK_PRESETS.find(preset => preset.id === "standard-16")!.marks);
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBefore + 1);
});

test("waymark preset does not touch the frozen world while the pull is running", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  const worldBefore = session.world;

  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });

  expect(session.world).toBe(worldBefore);
});

test("waymark preset resets to the raid default when the raid changes", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");

  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });
  session.setRaid("c1", "alternate", alternateRaid());

  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.raidId === "alternate" && entry.message.waymarkPresetId === null)).toBe(true);
});

function hintedRaid() {
  return applyBotPatterns(testRaid(), loadBotPatterns({ players: {}, hints: [{ t: 5, text: "Stack north" }] }));
}

test("hints are host-only, off by default, and baked into the world when enabled", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.setRaid("c1", "hinted", hintedRaid());
  expect(session.world.hints).toEqual([]);

  session.handle("c2", { type: "setHintsEnabled", enabled: true });
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can change hints")).toBe(true);

  session.handle("c1", { type: "setHintsEnabled", enabled: true });
  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.hintsEnabled)).toBe(true);

  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  expect(session.world.hints).toEqual([{ t: 5, text: "Stack north" }]);

  session.stop("c1");
  session.handle("c1", { type: "setHintsEnabled", enabled: false });
  expect(session.world.hints).toEqual([]);
});

test("hints setting survives a raid change", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.handle("c1", { type: "setHintsEnabled", enabled: true });
  session.setRaid("c1", "alternate", alternateRaid());

  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.raidId === "alternate" && entry.message.hintsEnabled)).toBe(true);
});

test("lobby events broadcast system messages with a timestamp", () => {
  let now = 1_000;
  const { session, sent } = makeSession({ now: () => now });
  const events = () => sent.flatMap(entry => entry.message.type === "system" && entry.clientId === "c1" ? [entry.message] : []);

  session.join("c1", "c1");
  now = 2_000;
  session.join("c2", "c2");
  session.claimSlot("c2", "mt");
  session.releaseSlot("c2", "mt");
  session.setRaid("c1", "alternate", alternateRaid());
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.pause("c1");
  session.play("c1");
  session.restart("c1");
  session.disconnectClient("c2");

  expect(events().map(message => message.event)).toEqual([
    { kind: "joined", connected: 1 },
    { kind: "joined", connected: 2 },
    { kind: "slotClaimed", playerId: "mt" },
    { kind: "slotReleased", playerId: "mt" },
    { kind: "raidSelected", raidName: "Alternate Test" },
    { kind: "slotClaimed", playerId: "mt" },
    { kind: "left", connected: 1 },
  ]);
  expect(events()[0].at).toBe(1_000);
  expect(events()[1].at).toBe(2_000);
});

test("host handoff broadcasts a hostChanged system message", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.disconnectClient("c1");

  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "system" && entry.message.event.kind === "hostChanged" && entry.message.event.hostParticipantId === "c2")).toBe(true);
});

test("bot pattern options are exposed in the lobby and selectable host-only", () => {
  const raid = botPatternOptionsRaid();
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.setRaid("c1", "bot-pattern", raid);

  const lobby = [...sent].reverse().find(entry => entry.clientId === "c1" && entry.message.type === "lobby")?.message;
  expect(lobby).toMatchObject({
    type: "lobby",
    botPatternOptions: [{ id: "default", name: "Default" }, { id: "alt", name: "Alt" }],
    botPatternId: "default",
  });

  session.setBotPattern("c2", "alt", raid);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can set the bot pattern")).toBe(true);

  session.setBotPattern("c1", "alt", raid);
  const updatedLobby = [...sent].reverse().find(entry => entry.clientId === "c1" && entry.message.type === "lobby")?.message;
  expect(updatedLobby).toMatchObject({ type: "lobby", botPatternId: "alt" });
});

test("bot pattern applies instantly to a stopped pull's frozen world", () => {
  const raid = botPatternOptionsRaid();
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "bot-pattern", raid);
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");
  const startedBefore = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;

  session.setBotPattern("c1", "alt", raid);

  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBefore + 1);
});

test("a raid with a single botPatterns file exposes one implicit Default option; a raid with none exposes no options", () => {
  const singlePatternRaid = loadRaid({ ...baseRaid, name: "Single Bot Pattern", arena: sessionArena, duration: 30, players: roster(), botPatterns: "does-not-matter" });
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "single-pattern", singlePatternRaid);

  const lobby = [...sent].reverse().find(entry => entry.clientId === "c1" && entry.message.type === "lobby")?.message;
  expect(lobby).toMatchObject({ type: "lobby", botPatternOptions: [{ id: "default", name: "Default" }], botPatternId: "default" });

  const noPatternLobby = [...sent].find(entry => entry.clientId === "c1" && entry.message.type === "lobby")?.message;
  expect(noPatternLobby).toMatchObject({ type: "lobby", botPatternOptions: [], botPatternId: null });
});

test("setRngConstraints validates choices without changing state on failure", () => {
  const raid = rngRaid();
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.setRaid("c1", "rng", raid);

  session.handle("c2", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can set RNG constraints")).toBe(true);

  session.handle("c1", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "rngConstraintsResult" && entry.message.ok)).toBe(true);

  session.handle("c1", { type: "setRngConstraints", constraints: { "plant-swap": 99 } });
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "rngConstraintsResult" && !entry.message.ok)).toHaveLength(1);
  const latestLobby = [...sent].reverse().find(entry => entry.message.type === "lobby")?.message;
  expect(latestLobby?.type).toBe("lobby");
  if (latestLobby?.type !== "lobby") throw new Error("expected lobby");
  expect(latestLobby.rngConstraints).toEqual({ "plant-swap": 1 });
});

test("non-host cannot toggle bot invincibility", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setBotsInvincible("c2", true);

  expect(session.world.players.some(player => player.control === "bot" && player.invincible)).toBe(false);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can change bot invincibility")).toBe(true);
});

test("edge actions survive later movement intents within the same tick's frame", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setIntent("c1", { move: { x: 0, z: 0 }, jump: true });
  session.setIntent("c1", { move: { x: 1, z: 0 } });
  session.step();

  const intent = session.inputLog[0].intents.mt!;
  expect(intent.jump).toBe(true);
  expect(intent.move).toEqual({ x: 1, z: 0 });
});

test("personal cooldown toggle survives merging, is consumed once, and resets on disconnect", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  const replica = new SimulationReplica();
  replica.adopt(session.world, 0, []);
  const message = ClientMessageSchema.parse({ type: "intent", intent: { move: { x: 0, z: 0 }, toggleCooldowns: true } });
  if (message.type !== "intent") throw new Error("Expected intent message");
  session.handle("c2", message);
  session.setIntent("c2", { move: { x: 1, z: 0 } });
  session.step();
  expect(session.inputLog[0].intents.ot?.toggleCooldowns).toBe(true);
  replica.apply(0, session.inputLog);
  expect(replica.world?.players.find(player => player.id === "ot")?.cooldownsDisabled).toBe(true);
  expect(replica.world?.players.filter(player => player.id !== "ot").every(player => !player.cooldownsDisabled)).toBe(true);
  session.step();
  expect(session.inputLog[1].intents.ot?.toggleCooldowns).toBeUndefined();
  replica.apply(0, session.inputLog);
  expect(replica.world?.players.find(player => player.id === "ot")?.cooldownsDisabled).toBe(true);
  session.disconnectClient("c2");
  session.step();
  replica.apply(0, session.inputLog);
  expect(replica.world?.players.find(player => player.id === "ot")?.cooldownsDisabled).toBe(false);
});

test("disconnect converts claimed slot back to bot", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.disconnectClient("c1");

  expect(session.slots.get("mt")).toBeNull();
  expect(session.world.players.find(player => player.id === "mt")?.control).toBe("bot");
});

test("host can switch raid in setup and keep standing reservations", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  session.setRaid("c1", "alternate", alternateRaid());

  expect(session.selectedRaidId).toBe("alternate");
  expect(session.slots.get("mt")).toBe("c1");
  expect(sent.some(entry => entry.message.type === "lobby" && entry.message.selectedRaidId === "alternate")).toBe(true);
});

test("non-host cannot switch raid", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");

  session.setRaid("c2", "alternate", alternateRaid());

  expect(session.raidId).toBe("test-raid");
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can change the raid")).toBe(true);
});

test("host cannot switch raid while playback is running", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.setRaid("c1", "alternate", alternateRaid());

  expect(session.raidId).toBe("test-raid");
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "error" && entry.message.message === "Stop or pause before changing raid")).toBe(true);
});

test("host can stop, switch raid, and keep a claimed player", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");

  session.stop("c1");
  session.setRaid("c1", "alternate", alternateRaid());

  expect(session.playback).toBe("stopped");
  expect(session.raidId).toBe("alternate");
  expect(session.world.time).toBe(0);
  expect(session.slots.get("mt")).toBe("c1");
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "playback" && entry.message.state === "stopped" && entry.message.raidId === "alternate")).toBe(true);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "started" && entry.message.yourPlayerId === "mt")).toBe(true);
});

test("host can restart the current raid", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  expect(session.inputLog.length).toBeGreaterThan(0);

  session.restart("c1");

  expect(session.playback).toBe("playing");
  expect(session.raidId).toBe("test-raid");
  expect(session.inputLog).toHaveLength(0);
  expect(session.world.time).toBe(0);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "playback" && entry.message.state === "playing")).toBe(true);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "started" && entry.message.yourPlayerId === "mt")).toBe(true);
});

test("late joiner is queued without being fast-forwarded into a running pull", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.setIntent("c1", { move: { x: 1, z: 0 } });
  session.step(false);
  session.step(false);

  session.join("c2", "c2");
  session.claimSlot("c2", "ot");

  expect(session.slots.get("ot")).toBe("c2");
  expect(session.pullRoster.has("ot")).toBe(false);
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "started")).toBe(false);
  expect(session.inputLog).toHaveLength(2);
  expect(session.inputLog.every(frame => frame.intents.ot === undefined)).toBe(true);
});

test("snapshot anchor: queued late join after host snapshot is not admitted", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 5; i++) session.step(false);

  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 3, world: { arena: {}, players: [], sentinel: true } });

  session.join("c2", "c2");
  session.claimSlot("c2", "ot");

  expect(session.pullRoster.has("ot")).toBe(false);
  expect(sent.some(e => e.clientId === "c2" && e.message.type === "started")).toBe(false);
});

test("snapshot anchor: desync resync uses snapshot + tail", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 5; i++) session.step(false);

  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 3, world: { arena: {}, players: [], sentinel: true } });

  session.reportWorldHash("c1", session.pullEpoch, 1, 111);
  const beforeResync = sent.filter(e => e.clientId === "c2" && e.message.type === "started").length;
  session.reportWorldHash("c2", session.pullEpoch, 1, 222);

  const resyncs = sent.filter(e => e.clientId === "c2" && e.message.type === "started");
  expect(resyncs).toHaveLength(beforeResync + 1);
  const msg = resyncs[resyncs.length - 1].message as Extract<ServerMessage, { type: "started" }>;
  expect(msg.baseTick).toBe(3);
  expect(msg.frames).toHaveLength(2);
});

test("snapshot anchor: non-host snapshot is rejected", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 3; i++) session.step(false);

  session.handle("c2", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 2, world: { arena: {}, players: [], sentinel: true } });

  session.reportWorldHash("c1", session.pullEpoch, 1, 111);
  const beforeResync = sent.filter(e => e.clientId === "c2" && e.message.type === "started").length;
  session.reportWorldHash("c2", session.pullEpoch, 1, 222);

  const resyncs = sent.filter(e => e.clientId === "c2" && e.message.type === "started");
  expect(resyncs).toHaveLength(beforeResync + 1);
  const msg = resyncs[resyncs.length - 1].message as Extract<ServerMessage, { type: "started" }>;
  expect(msg.baseTick).toBe(0);
  expect(msg.frames).toHaveLength(3);
});

test("snapshot anchor: resetPull clears the snapshot", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 5; i++) session.step(false);

  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 3, world: { arena: {}, players: [], sentinel: true } });

  const beforeRestart = sent.filter(e => e.clientId === "c2" && e.message.type === "started").length;
  session.restart("c1");

  const started = sent.filter(e => e.clientId === "c2" && e.message.type === "started");
  expect(started).toHaveLength(beforeRestart + 1);
  const msg = started[started.length - 1].message as Extract<ServerMessage, { type: "started" }>;
  expect(msg.baseTick).toBe(0);
  expect(msg.frames).toHaveLength(0);
});

test("snapshot anchor: monotonic — older snapshot does not replace newer", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 5; i++) session.step(false);

  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 4, world: { arena: {}, players: [], snap: "new" } });
  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 2, world: { arena: {}, players: [], snap: "old" } });

  session.reportWorldHash("c1", session.pullEpoch, 1, 111);
  const beforeResync = sent.filter(e => e.clientId === "c2" && e.message.type === "started").length;
  session.reportWorldHash("c2", session.pullEpoch, 1, 222);

  const resyncs = sent.filter(e => e.clientId === "c2" && e.message.type === "started");
  expect(resyncs).toHaveLength(beforeResync + 1);
  const msg = resyncs[resyncs.length - 1].message as Extract<ServerMessage, { type: "started" }>;
  expect(msg.baseTick).toBe(4);
  expect((msg.world as any)?.snap).toBe("new");
});

test("snapshot anchor: malformed world is rejected (falls back to full log)", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 5; i++) session.step(false);

  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION, tick: 3, world: { bogus: true } });

  session.reportWorldHash("c1", session.pullEpoch, 1, 111);
  const beforeResync = sent.filter(e => e.clientId === "c2" && e.message.type === "started").length;
  session.reportWorldHash("c2", session.pullEpoch, 1, 222);

  const resyncs = sent.filter(e => e.clientId === "c2" && e.message.type === "started");
  expect(resyncs).toHaveLength(beforeResync + 1);
  const msg = resyncs[resyncs.length - 1].message as Extract<ServerMessage, { type: "started" }>;
  expect(msg.baseTick).toBe(0);
  expect(msg.frames).toHaveLength(5);
});

test("snapshot anchor: incompatible format is rejected explicitly", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.handle("c1", { type: "claimSlot", playerId: "mt" });
  session.handle("c1", { type: "start" });

  session.handle("c1", { type: "snapshot", pull: session.pullEpoch, formatVersion: SNAPSHOT_FORMAT_VERSION + 1, tick: 0, world: session.world });

  expect(sent.some(entry => entry.clientId === "c1"
    && entry.message.type === "error"
    && entry.message.message.includes("Unsupported snapshot format"))).toBe(true);
});

test("only the host can end the session via simEnded", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");

  session.simEnded("c2", session.pullEpoch, 5);
  expect(session.playback).toBe("playing");
  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error")).toBe(true);

  for (let i = 0; i < 5; i++) session.step(false);
  session.simEnded("c1", session.pullEpoch, 5);
  expect(session.playback).toBe("done");
  expect(sent.some(entry => entry.message.type === "playback" && entry.message.state === "done")).toBe(true);
});

test("divergent world hashes for a tick resync the offending client", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  session.reportWorldHash("c1", session.pullEpoch, 1, 111);
  const before = sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length;
  session.reportWorldHash("c2", session.pullEpoch, 1, 222);

  const after = sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length;
  expect(after).toBe(before + 1);
});

test("matching world hashes do not resync", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  session.reportWorldHash("c1", session.pullEpoch, 1, 999);
  const before = sent.filter(entry => entry.message.type === "started").length;
  session.reportWorldHash("c2", session.pullEpoch, 1, 999);
  expect(sent.filter(entry => entry.message.type === "started").length).toBe(before);
});

test("non-host report before the host's is buffered, then judged against the host's hash", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.join("c3", "c3");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.claimSlot("c3", "h1");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);

  session.reportWorldHash("c2", session.pullEpoch, 1, 222);
  session.reportWorldHash("c3", session.pullEpoch, 1, 999);
  const startedBefore = (id: string) => sent.filter(e => e.clientId === id && e.message.type === "started").length;
  const c2Before = startedBefore("c2");
  const c3Before = startedBefore("c3");

  session.reportWorldHash("c1", session.pullEpoch, 1, 999);
  expect(startedBefore("c2")).toBe(c2Before + 1);
  expect(startedBefore("c3")).toBe(c3Before);
});

test("a simEnded from the previous pull does not end a restarted pull", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  for (let i = 0; i < 5; i++) session.step(false);
  const stalePull = session.pullEpoch;

  session.restart("c1");
  for (let i = 0; i < 5; i++) session.step(false);
  session.simEnded("c1", stalePull, 5);

  expect(session.playback).toBe("playing");
});

test("world hashes from the previous pull are ignored", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);
  const stalePull = session.pullEpoch;

  session.restart("c1");
  session.step(false);
  session.reportWorldHash("c1", session.pullEpoch, 1, 111);
  const before = sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length;
  session.reportWorldHash("c2", stalePull, 1, 222);

  expect(sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length).toBe(before);
});

test("a host outside the pull is not the hash, snapshot or end-of-pull authority", () => {
  const { session, sent } = makeSession();
  session.join("host", "host");
  session.join("c2", "c2");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("host");
  session.start("host");
  for (let i = 0; i < 3; i++) session.step(false);
  const startedBefore = sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started").length;

  session.reportWorldHash("host", session.pullEpoch, 1, 111);
  session.reportWorldHash("c2", session.pullEpoch, 1, 222);
  session.simEnded("host", session.pullEpoch, 3);

  expect(session.playback).toBe("playing");
  expect(sent.filter(entry => entry.clientId === "c2" && entry.message.type === "started")).toHaveLength(startedBefore);
});

test("frames reach only pull participants", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("setup", "setup");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.join("queued", "queued");
  session.claimSlot("queued", "ot");
  session.step();

  const recipients = sent.filter(entry => entry.message.type === "frames").map(entry => entry.clientId);
  expect(recipients).toEqual(["c1"]);
});

test("a mid-pull leave does not rewrite the pull's tick-zero world", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.setBotsInvincible("c1", true);
  session.enterWorkshop("c1");
  session.start("c1");
  session.step(false);
  const base = session.world;

  session.releaseSlot("c2", "ot");
  session.disconnectClient("c2");

  expect(session.world).toBe(base);
  expect(session.world.players.find(player => player.id === "ot")).toMatchObject({ control: "human", invincible: false });
});

test("host can restart after the session ends", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.playback = "done" as PlaybackState;
  const sentBeforeRestart = sent.length;

  session.restart("c1");

  expect(session.playback).toBe("playing");
  expect(session.world.time).toBe(0);
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "playback" && entry.message.state === "playing")).toBe(true);

  const fromRestart = sent.slice(sentBeforeRestart).filter(entry => entry.clientId === "c1");
  const lobbyRunningIndex = fromRestart.findIndex(entry => entry.message.type === "lobby" && entry.message.playbackState === "playing");
  const startedIndex = fromRestart.findIndex(entry => entry.message.type === "started");
  expect(lobbyRunningIndex).toBeGreaterThanOrEqual(0);
  expect(lobbyRunningIndex).toBeLessThan(startedIndex);
});

test("client can re-enter after leaving a finished session", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.playback = "done" as PlaybackState;

  const startedBeforeClaim = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;
  session.releaseSlot("c1", "mt");
  session.claimSlot("c1", "mt");

  expect(session.playback).toBe("done");
  expect(session.slots.get("mt")).toBe("c1");
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBeforeClaim);
});

test("observer can re-enter after leaving a finished session", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimObserver("c1");
  session.enterWorkshop("c1");
  session.start("c1");
  session.playback = "done" as PlaybackState;

  const startedBeforeClaim = sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started").length;
  session.releaseObserver("c1");
  session.claimObserver("c1");

  expect(session.playback).toBe("done");
  expect(session.observers.has("c1")).toBe(true);
  expect(sent.filter(entry => entry.clientId === "c1" && entry.message.type === "started")).toHaveLength(startedBeforeClaim);
});

test("releasing observer mode is idempotent", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimObserver("c1");
  session.releaseObserver("c1");
  const errorsBeforeDuplicate = sent.filter(entry => entry.message.type === "error").length;

  session.releaseObserver("c1");

  expect(sent.filter(entry => entry.message.type === "error")).toHaveLength(errorsBeforeDuplicate);
});

test("host can stop after the session ends", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.playback = "done" as PlaybackState;

  session.stop("c1");

  expect(session.playback).toBe("stopped");
  expect(sent.some(entry => entry.clientId === "c1" && entry.message.type === "playback" && entry.message.state === "stopped")).toBe(true);
});

test("host can switch raid after the session ends", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.playback = "done" as PlaybackState;

  session.setRaid("c1", "alternate", alternateRaid());

  expect(session.raidId).toBe("alternate");
  expect(session.playback).toBe("stopped");
});


test("empty raid synthesizes the canonical eight slots", async () => {
  const raid = await loadSessionRaid(EMPTY_RAID_ID, "");
  const sent: Array<{ clientId: string; message: ServerMessage }> = [];
  const session = new RelayRoom();
  session.init({
    id: "empty-room",
    raidId: EMPTY_RAID_ID,
    raid,
    send: (clientId, message) => sent.push({ clientId, message }),
    autoTick: false,
  });

  expect(session.world.players.map(player => player.id)).toEqual(["mt", "ot", "h1", "h2", "r1", "r2", "m1", "m2"]);
  expect([...session.slots.values()]).toHaveLength(8);
  expect(sent).toHaveLength(0);
});

test("inactive lobby expires after configured timeout", () => {
  let now = 0;
  const { session } = makeSession({ now: () => now, lobbyTimeoutMs: 1000 });

  expect(session.isExpired()).toBe(false);
  now = 1000;
  expect(session.isExpired()).toBe(true);
});

test("an unused lobby expires on the shorter empty timeout", () => {
  let now = 0;
  const { session } = makeSession({ now: () => now });

  expect(session.isExpired()).toBe(false);
  now = EMPTY_LOBBY_TIMEOUT_MS;
  expect(session.isExpired()).toBe(true);
});

test("claiming a slot keeps the lobby on the full timeout", () => {
  let now = 0;
  const { session } = makeSession({ now: () => now });
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");

  now = EMPTY_LOBBY_TIMEOUT_MS;
  expect(session.isExpired()).toBe(false);
  now = LOBBY_TIMEOUT_MS;
  expect(session.isExpired()).toBe(true);
});

test("finished session expires once idle past the timeout", () => {
  let now = 0;
  const { session } = makeSession({ now: () => now, lobbyTimeoutMs: 1000 });
  session.playback = "done" as PlaybackState;

  expect(session.isExpired()).toBe(false);
  now = 1000;
  expect(session.isExpired()).toBe(true);
});

test("running session never expires by idle timeout", () => {
  let now = 0;
  const { session } = makeSession({ now: () => now, lobbyTimeoutMs: 1000 });
  session.playback = "playing";

  now = 60_000;
  expect(session.isExpired()).toBe(false);
});


test("client message schema rejects malformed intent packets", () => {
  const parsed = ClientMessageSchema.safeParse({
    type: "intent",
    intent: { move: { x: Number.NaN, z: 0 } },
  });

  expect(parsed.success).toBe(false);
});

test("client message schema rejects out-of-range intent magnitudes", () => {
  const parsed = ClientMessageSchema.safeParse({
    type: "intent",
    intent: { move: { x: 1e9, z: 0 } },
  });

  expect(parsed.success).toBe(false);
});

test("capacity snapshot reports availability", () => {
  expect(capacitySnapshot(3, 10)).toEqual({ sessions: 3, maxSessions: 10, availableSessions: 7 });
});

test("capacity snapshot clamps availability at zero", () => {
  expect(capacitySnapshot(12, 10)).toEqual({ sessions: 12, maxSessions: 10, availableSessions: 0 });
});

test("client message schema accepts bot invincibility toggle", () => {
  const parsed = ClientMessageSchema.safeParse({ type: "setBotsInvincible", enabled: true });

  expect(parsed.success).toBe(true);
});

test("client message schema accepts bot invisibility toggle and rejects a non-boolean", () => {
  expect(ClientMessageSchema.safeParse({ type: "setBotsInvisible", enabled: true }).success).toBe(true);
  expect(ClientMessageSchema.safeParse({ type: "setBotsInvisible", enabled: "yes" }).success).toBe(false);
});

test("only the host can set the shared replay", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  sent.length = 0;

  session.handle("c2", { type: "setReplay", view: { pull: 1, playing: false, tick: 0 } });

  expect(sent.some(entry => entry.clientId === "c2" && entry.message.type === "error" && entry.message.message === "Only the host can control replays")).toBe(true);
  expect(sent.some(entry => entry.message.type === "replay")).toBe(false);
});

test("host replay broadcasts to every client and stops a live pull", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.claimSlot("c1", "mt");
  session.claimSlot("c2", "ot");
  session.enterWorkshop("c1");
  session.start("c1");
  sent.length = 0;

  session.handle("c1", { type: "setReplay", view: { pull: 2, playing: false, tick: 0 } });

  expect(session.playback).toBe("stopped");
  expect(sent.filter(entry => entry.message.type === "started").map(entry => entry.clientId).sort()).toEqual(["c1", "c2"]);
  const replays = sent.filter(entry => entry.message.type === "replay");
  expect(replays.map(entry => entry.clientId).sort()).toEqual(["c1", "c2"]);
  expect(replays[0].message).toEqual({ type: "replay", view: { pull: 2, playing: false, tick: 0 } });
});

test("late joiner receives the shared replay advanced by the elapsed time", () => {
  let now = 1_000;
  const { session, sent } = makeSession({ now: () => now });
  session.join("c1", "c1");
  session.handle("c1", { type: "setReplay", view: { pull: 1, playing: true, tick: 30 } });
  now += 1_000;
  sent.length = 0;

  session.join("c2", "c2");

  const replay = sent.find(entry => entry.clientId === "c2" && entry.message.type === "replay");
  expect(replay?.message).toEqual({ type: "replay", view: { pull: 1, playing: true, tick: 90 } });
});

test("host leaving or disconnecting clears the shared replay", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.handle("c1", { type: "setReplay", view: { pull: 1, playing: false, tick: 0 } });
  sent.length = 0;
  session.leave("c1");
  expect(sent.find(entry => entry.clientId === "c2" && entry.message.type === "replay")?.message).toEqual({ type: "replay", view: null });

  session.handle("c1", { type: "setReplay", view: { pull: 1, playing: false, tick: 0 } });
  sent.length = 0;
  session.disconnectClient("c1");
  expect(sent.find(entry => entry.clientId === "c2" && entry.message.type === "replay")?.message).toEqual({ type: "replay", view: null });
});

test("setReplay messages are validated", () => {
  expect(ClientMessageSchema.safeParse({ type: "setReplay", view: null }).success).toBe(true);
  expect(ClientMessageSchema.safeParse({ type: "setReplay", view: { pull: 1, playing: true, tick: -1 } }).success).toBe(false);
  expect(ClientMessageSchema.safeParse({ type: "setReplay", view: { pull: 1.5, playing: true, tick: 0 } }).success).toBe(false);
});

test("a refreshed participant keeps its reservation when the stale socket leaves afterwards", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-a", "pa");
  session.claimSlot("pa", "mt");

  session.join("socket-a2", "pa");
  session.disconnectClient("socket-a");

  expect(session.slots.get("mt")).toBe("pa");
  const lobby = [...sent].reverse().find(entry => entry.clientId === "socket-a2" && entry.message.type === "lobby")?.message;
  expect(lobby?.type === "lobby" && lobby.slots.find(slot => slot.playerId === "mt")).toMatchObject({ claimedByYou: true, queuedByYou: false });
});

test("a participant that disconnects without a replacement releases its slot", () => {
  const { session } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-a", "pa");
  session.claimSlot("pa", "mt");

  session.disconnectClient("socket-a");
  expect(session.slots.get("mt")).toBeNull();

  session.join("socket-b", "pb");
  session.claimSlot("pb", "mt");
  expect(session.slots.get("mt")).toBe("pb");
});

test("a mid-raid reservation is queued and only joins the roster after a stop", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");
  session.start("host");
  session.step(false);

  session.join("socket-b", "pb");
  session.claimSlot("pb", "ot");
  session.setIntent("pb", { move: { x: 1, z: 0 } });
  session.step(false);

  expect(session.pullRoster.has("ot")).toBe(false);
  expect(session.inputLog.at(-1)?.intents.ot).toBeUndefined();
  expect(sent.some(entry => entry.clientId === "socket-b" && entry.message.type === "started")).toBe(false);

  session.stop("host");
  expect(session.pullRoster.get("ot")).toBe("pb");
  expect(session.world.time).toBe(0);
  expect(session.raidId).toBe("test-raid");
  expect(sent.some(entry => entry.clientId === "socket-b" && entry.message.type === "started" && entry.message.yourPlayerId === "ot")).toBe(true);
});

test("losing the host hands it to the next player and keeps the raid running", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-b", "pb");
  session.join("socket-c", "pc");
  session.claimSlot("host", "mt");
  session.claimSlot("pb", "ot");
  session.claimSlot("pc", "h1");
  session.enterWorkshop("host");
  session.start("host");
  session.step(false);
  sent.length = 0;

  session.disconnectClient("host-socket");

  expect(session.hostParticipantId).toBe("pb");
  expect(session.phase).toBe("raid");
  expect(session.playback).toBe("playing");
  expect(sent.some(entry => entry.message.type === "transition")).toBe(false);
  expect(sent.find(entry => entry.clientId === "socket-c" && entry.message.type === "playback")?.message).toMatchObject({ hostParticipantId: "pb", state: "playing" });

  session.step();
  expect(session.inputLog.at(-1)?.intents.mt).toBeUndefined();
  expect(sent.some(entry => entry.clientId === "socket-b" && entry.message.type === "frames")).toBe(true);
});

test("the handed-off host becomes the hash and end-of-pull authority", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-b", "pb");
  session.join("socket-c", "pc");
  session.claimSlot("host", "mt");
  session.claimSlot("pb", "ot");
  session.claimSlot("pc", "h1");
  session.enterWorkshop("host");
  session.start("host");
  for (let i = 0; i < 3; i++) session.step(false);
  session.disconnectClient("host-socket");

  session.reportWorldHash("pb", session.pullEpoch, 1, 111);
  const before = sent.filter(entry => entry.clientId === "socket-c" && entry.message.type === "started").length;
  session.reportWorldHash("pc", session.pullEpoch, 1, 222);
  expect(sent.filter(entry => entry.clientId === "socket-c" && entry.message.type === "started")).toHaveLength(before + 1);

  session.simEnded("pb", session.pullEpoch, 3);
  expect(session.playback).toBe("done");
});

test("a host reload mid-raid hands the host off instead of ending the raid", () => {
  const { session } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-b", "pb");
  session.claimSlot("host", "mt");
  session.claimSlot("pb", "ot");
  session.enterWorkshop("host");
  session.start("host");

  session.join("host-socket-2", "host");

  expect(session.hostParticipantId).toBe("pb");
  expect(session.phase).toBe("raid");
  expect(session.pullRoster.has("mt")).toBe(false);
  expect(session.slots.get("mt")).toBe("host");
});

test("the raid ends to the workshop only when every pull participant is gone", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-b", "pb");
  session.join("socket-idle", "idle");
  session.claimSlot("host", "mt");
  session.claimSlot("pb", "ot");
  session.enterWorkshop("host");
  session.start("host");

  session.disconnectClient("host-socket");
  expect(session.phase).toBe("raid");

  session.disconnectClient("socket-b");
  expect(session.phase).toBe("workshop");
  expect(session.raidId).toBe(EMPTY_RAID_ID);
  expect(session.hostParticipantId).toBe("idle");
  expect(sent.some(entry => entry.clientId === "socket-idle" && entry.message.type === "transition" && entry.message.reason === "noParticipants")).toBe(true);
});

test("a raid whose participants all leave ends even while a setup client stays connected", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-b", "pb");
  session.join("socket-c", "pc");
  session.claimSlot("pb", "mt");
  session.enterWorkshop("host");
  session.start("host");
  sent.length = 0;

  session.disconnectClient("socket-b");

  expect(session.phase).toBe("workshop");
  expect(sent.some(entry => entry.clientId === "socket-c" && entry.message.type === "transition" && entry.message.reason === "noParticipants")).toBe(true);
});

test("a non-host refresh leaves the running pull but keeps its seat for the next one", () => {
  const { session } = makeSession();
  session.join("host-socket", "host");
  session.join("socket-b", "pb");
  session.claimSlot("host", "mt");
  session.claimSlot("pb", "ot");
  session.enterWorkshop("host");
  session.start("host");

  session.join("socket-b2", "pb");

  expect(session.phase).toBe("raid");
  expect(session.pullRoster.has("ot")).toBe(false);
  expect(session.slots.get("ot")).toBe("pb");

  session.restart("host");
  expect(session.pullRoster.get("ot")).toBe("pb");
});

test("restart keeps the raid phase instead of passing through the workshop", () => {
  const { session } = makeSession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");
  session.start("host");

  session.restart("host");
  expect(session.phase).toBe("raid");
  expect(session.playback).toBe("playing");
  expect(session.raidId).toBe("test-raid");
});

test("the workshop cannot be started as a raid", () => {
  const { session, sent } = makeDefaultLobbySession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");

  session.start("host");

  expect(session.phase).toBe("workshop");
  expect(sent.some(entry => entry.message.type === "error" && entry.message.message === "Select a raid before starting")).toBe(true);
});

test("a stopped lobby can be resumed or restarted", () => {
  const { session } = makeDefaultLobbySession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");

  session.stop("host");
  expect(session.playback).toBe("stopped");
  session.play("host");
  expect(session.phase).toBe("workshop");
  expect(session.playback).toBe("playing");

  session.stop("host");
  session.restart("host");
  expect(session.phase).toBe("workshop");
  expect(session.playback).toBe("playing");
  expect(session.raidId).toBe(EMPTY_RAID_ID);
});

test("the workshop ends at its duration while a raid keeps relaying past it", () => {
  const { session } = makeSession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");

  session.enterWorkshop("host");
  const workshopTicks = session.world.duration * 60;
  for (let i = 0; i < workshopTicks; i++) session.step(false);
  expect(session.playback).toBe("done");

  session.enterWorkshop("host");
  session.setRaid("host", "test-raid", testRaid());
  session.start("host");
  const raidTicks = session.world.duration * 60;
  for (let i = 0; i < raidTicks; i++) session.step(false);
  expect(session.playback).toBe("playing");
});

test("selecting a raid from the lobby swaps to it stopped at tick zero", () => {
  const { session, sent } = makeDefaultLobbySession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");

  session.setRaid("host", "test-raid", testRaid());

  expect(session.phase).toBe("raid");
  expect(session.raidId).toBe("test-raid");
  expect(session.selectedRaidId).toBe("test-raid");
  expect(session.playback).toBe("stopped");
  expect(session.world.time).toBe(0);
  expect(session.inputLog).toHaveLength(0);
  expect(session.pullRoster.get("mt")).toBe("host");
  expect(sent.some(entry => entry.clientId === "host-socket" && entry.message.type === "started" && entry.message.yourPlayerId === "mt")).toBe(true);

  session.play("host");
  expect(session.playback).toBe("playing");
  expect(session.raidId).toBe("test-raid");
});

test("START re-runs the raid already selected in the lobby", () => {
  const { session } = makeSession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");

  session.start("host");

  expect(session.phase).toBe("raid");
  expect(session.raidId).toBe("test-raid");
  expect(session.playback).toBe("playing");
});

test("the selected raid is locked mid-pull and swappable once stopped", () => {
  const { session, sent } = makeSession();
  session.join("host-socket", "host");
  session.claimSlot("host", "mt");
  session.enterWorkshop("host");
  session.start("host");

  session.setRaid("host", "alternate", alternateRaid());
  expect(session.selectedRaidId).toBe("test-raid");
  expect(sent.some(entry => entry.message.type === "error" && entry.message.message === "Stop or pause before changing raid")).toBe(true);

  session.stop("host");
  session.setRaid("host", "alternate", alternateRaid());
  expect(session.selectedRaidId).toBe("alternate");
  expect(session.raidId).toBe("alternate");
  expect(session.phase).toBe("raid");
  expect(session.world.time).toBe(0);
});

test("re-sending the current waymark preset does not rebuild the frozen world", () => {
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");
  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });
  const world = session.world;
  const epoch = session.pullEpoch;
  const sentBefore = sent.length;

  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });

  expect(session.world).toBe(world);
  expect(session.pullEpoch).toBe(epoch);
  expect(sent).toHaveLength(sentBefore);
});

test("re-sending the current hints setting does not rebuild the frozen world", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.stop("c1");
  session.handle("c1", { type: "setHintsEnabled", enabled: true });
  const world = session.world;

  session.handle("c1", { type: "setHintsEnabled", enabled: true });

  expect(session.world).toBe(world);
});

test("pull settings changed while paused wait for the next pull", () => {
  const logFactory = makeLogFactory();
  const raid = applyBotPatterns(botPatternOptionsRaid(), loadBotPatterns({ players: {}, hints: [{ t: 5, text: "Stack north" }] }));
  const { session } = makeSession({ createSessionLog: logFactory.createSessionLog });
  session.join("c1", "c1");
  session.setRaid("c1", "bot-pattern", raid);
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step();
  session.step();
  session.pause("c1");
  const world = session.world;
  const epoch = session.pullEpoch;

  session.handle("c1", { type: "setWaymarkPreset", presetId: "standard-16" });
  session.handle("c1", { type: "setHintsEnabled", enabled: true });
  session.setBotPattern("c1", "alt", raid);

  expect(session.world).toBe(world);
  expect(session.pullEpoch).toBe(epoch);
  expect(session.inputLog).toHaveLength(2);

  session.play("c1");
  session.step();
  expect(logFactory.logs).toHaveLength(1);
  expect(logFactory.logs[0]!.frames.map(entry => (entry as { startTick: number }).startTick)).toEqual([0, 1, 2]);

  session.restart("c1");
  expect(session.world.waymarks).toEqual(WAYMARK_PRESETS.find(preset => preset.id === "standard-16")!.marks);
  expect(session.world.hints).toEqual([{ t: 5, text: "Stack north" }]);
});

test("RNG constraints changed while paused wait for the next pull", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "rng", rngRaid());
  session.claimSlot("c1", "mt");
  session.enterWorkshop("c1");
  session.start("c1");
  session.step();
  session.pause("c1");
  const world = session.world;

  session.handle("c1", { type: "setRngConstraints", constraints: { "plant-swap": 1 } });

  expect(session.world).toBe(world);
  expect(session.inputLog).toHaveLength(1);
});

test("messages from a disconnected participant are ignored", () => {
  const { session } = makeSession();
  session.join("c1", "c1");
  session.join("c2", "c2");
  session.disconnectClient("c2");

  session.handle("c2", { type: "claimSlot", playerId: "mt" });
  session.handle("c2", { type: "claimObserver" });

  expect(session.slots.get("mt")).toBeNull();
  expect(session.observers.size).toBe(0);
});

test("an unknown bot pattern is rejected without changing the selection", () => {
  const raid = botPatternOptionsRaid();
  const { session, sent } = makeSession();
  session.join("c1", "c1");
  session.setRaid("c1", "bot-pattern", raid);
  const sentBefore = sent.length;

  session.setBotPattern("c1", "nope", raid);

  expect(sent.slice(sentBefore).map(entry => entry.message)).toEqual([{ type: "error", message: "Unknown bot pattern" }]);
  session.sendLobby("c1");
  expect(sent.at(-1)!.message).toMatchObject({ type: "lobby", botPatternId: "default" });
});
