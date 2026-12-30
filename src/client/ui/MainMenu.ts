import {
  EMPTY_RAID_ID,
  MAX_RAIDS,
  RAID_ID_REGEX,
  RAID_SEGMENT_REGEX,
  SessionIdSchema,
  normalizeRaidName,
  type LobbySlot,
  type RaidCategory,
  type RaidEntry,
  type ServerMessage,
} from "@model/protocol";
import type { World } from "@model/types";
import type { NetClient } from "../net";
import { createElement, el } from "./dom";
import { participantIdentity } from "../participant";

const LOBBY_SLOT_ORDER = ["mt", "ot", "h1", "h2", "m1", "m2", "r1", "r2"] as const;

export type LobbyMessage = Extract<ServerMessage, { type: "lobby" }>;
function normalizeRaidEntry(value: unknown): RaidEntry | null {
  if (!value || typeof value !== "object") return null;

  const entry = value as { id?: unknown; name?: unknown };
  if (typeof entry.id !== "string" || !RAID_ID_REGEX.test(entry.id)) return null;

  const name = normalizeRaidName(entry.name);
  if (!name) return null;

  return { id: entry.id, name };
}

function normalizeCategory(value: unknown): RaidCategory | null {
  if (!value || typeof value !== "object") return null;

  const cat = value as { id?: unknown; name?: unknown; description?: unknown; raids?: unknown };
  if (typeof cat.id !== "string" || !RAID_SEGMENT_REGEX.test(cat.id)) return null;

  const name = normalizeRaidName(cat.name);
  if (!name) return null;

  const description = typeof cat.description === "string" ? cat.description : "";
  const raids = Array.isArray(cat.raids)
    ? cat.raids.map(normalizeRaidEntry).filter((entry): entry is RaidEntry => entry !== null)
    : [];

  return { id: cat.id, name, description, raids };
}

export async function loadRaidCategories(): Promise<RaidCategory[]> {
  const res = await fetch("/api/raids");
  if (!res.ok) throw new Error(`Failed to load raid list: ${res.status}`);
  const json: unknown = await res.json();
  if (!Array.isArray(json)) throw new Error("Invalid raid list");

  let total = 0;
  const categories: RaidCategory[] = [];
  for (const value of json) {
    const category = normalizeCategory(value);
    if (!category) continue;
    category.raids = category.raids.slice(0, MAX_RAIDS - total);
    total += category.raids.length;
    categories.push(category);
  }
  return categories;
}

export class LandingScreen {
  private readonly overlay = el("div", { id: "yas-menu" });
  private resolve: (sessionId: string) => void = () => {};

  constructor(private readonly notice?: string) {}

  open(): Promise<string> {
    const createBtn = createElement("button", "yas-menu-start", "CREATE NEW SESSION");
    createBtn.id = "yas-menu-start-btn";
    createBtn.addEventListener("click", () => this.createSession());

    const panel = createElement("div", "yas-menu-panel");
    panel.append(
      createElement("div", "yas-menu-title", "YET ANOTHER SIM"),
      createElement("div", "yas-menu-subtitle", "CREATE SESSION"),
      createElement("div", "yas-landing-note", "A UUID session link will be created. Copy the page URL to invite others."),
    );
    if (this.notice) panel.appendChild(createElement("div", "yas-menu-error", this.notice));
    panel.appendChild(createBtn);
    this.overlay.appendChild(panel);
    document.body.appendChild(this.overlay);
    createBtn.focus();
    return new Promise(resolve => { this.resolve = resolve; });
  }

  dispose(): void {
    this.overlay.remove();
  }

  private createSession(): void {
    const parsed = SessionIdSchema.safeParse(crypto.randomUUID());
    if (!parsed.success) throw new Error("Failed to create session id");

    history.replaceState(null, "", `?s=${encodeURIComponent(parsed.data)}`);
    this.dispose();
    this.resolve(parsed.data);
  }
}

export type SessionEntry = { world: World; yourPlayerId: string | null; lobby: LobbyMessage | null };
type LobbyResult = ({ kind: "started" } & SessionEntry) | { kind: "expired" };

function lobbySubtitle(message: LobbyMessage): string {
  if (message.phase === "setup") return "CLAIM PARTY SLOT";
  if (message.phase === "workshop") return "LOBBY";
  if (message.playbackState === "playing") return `${message.raidName.toUpperCase()} — IN PROGRESS`;
  if (message.playbackState === "paused") return `${message.raidName.toUpperCase()} — PAUSED`;
  if (message.playbackState === "done") return `${message.raidName.toUpperCase()} — FINISHED`;
  return `${message.raidName.toUpperCase()} — STOPPED`;
}

export class LobbyScreen {
  private readonly panel = createElement("div", "yas-menu-panel");
  private readonly overlay = el("div", { id: "yas-menu" }, [this.panel]);
  private resolve: (result: LobbyResult) => void = () => {};
  private subscriptions: (() => void)[] = [];
  private lastLobby: LobbyMessage | null = null;

  constructor(
    private readonly net: NetClient,
    private readonly sessionId: string,
    private readonly notice?: string,
  ) {}

  open(): Promise<LobbyResult> {
    const result = new Promise<LobbyResult>(resolve => { this.resolve = resolve; });
    document.body.appendChild(this.overlay);
    this.subscriptions = [
      this.net.on("lobby", message => this.renderLobby(message)),
      this.net.on("started", message => this.finish({
        kind: "started",
        world: message.world,
        yourPlayerId: message.yourPlayerId,
        lobby: this.lastLobby,
      })),
      this.net.on("sessionExpired", () => this.finish({ kind: "expired" })),
      this.net.on("error", message => this.showError(message.message)),
    ];
    this.renderHeader("WAITING FOR LOBBY");
    this.net.send({ type: "join", sessionId: this.sessionId, raidId: EMPTY_RAID_ID, participantId: participantIdentity.id });
    return result;
  }

  dispose(): void {
    for (const unsubscribe of this.subscriptions) unsubscribe();
    this.subscriptions = [];
    this.overlay.remove();
  }

  private finish(result: LobbyResult): void {
    this.dispose();
    this.resolve(result);
  }

  private showError(message: string): void {
    let errorEl = this.panel.querySelector<HTMLDivElement>(".yas-menu-error");
    if (!errorEl) {
      errorEl = createElement("div", "yas-menu-error");
      this.panel.appendChild(errorEl);
    }
    errorEl.textContent = message;
  }

  private renderHeader(subtitle: string): void {
    this.panel.replaceChildren(
      createElement("div", "yas-menu-title", "YET ANOTHER SIM"),
      createElement("div", "yas-menu-subtitle", subtitle),
    );
  }

  private renderSlot(slot: LobbySlot, claimedByMe: boolean, observingByMe: boolean): HTMLElement {
    const row = createElement("div", "yas-lobby-slot");
    const meta = createElement("div", "yas-lobby-slot-meta");
    meta.append(
      createElement("span", "yas-lobby-slot-id", slot.playerId),
      createElement("span", "yas-lobby-slot-role", slot.role.toUpperCase()),
    );

    const ownedByYou = slot.claimedByYou || slot.queuedByYou;
    const status = slot.queuedByYou ? "QUEUED" : slot.claimedByYou ? "YOU" : slot.claimed ? "CLAIMED" : "BOT";
    const action = createElement("button", "yas-lobby-slot-action", ownedByYou ? "RELEASE" : "CLAIM");
    action.disabled = (slot.claimed && !ownedByYou) || (!ownedByYou && (claimedByMe || observingByMe));
    action.addEventListener("click", () => {
      this.net.send(ownedByYou
        ? { type: "releaseSlot", playerId: slot.playerId }
        : { type: "claimSlot", playerId: slot.playerId });
    });

    row.append(meta, createElement("div", "yas-lobby-slot-status", status), action);
    return row;
  }

  private renderObserverSlot(message: LobbyMessage, claimedByMe: boolean): HTMLElement {
    const row = createElement("div", "yas-lobby-slot");
    const meta = createElement("div", "yas-lobby-slot-meta");
    meta.append(
      createElement("span", "yas-lobby-slot-id", "obs"),
      createElement("span", "yas-lobby-slot-role", "OBSERVER"),
    );

    const observingOrQueued = message.observingByYou || message.observerQueuedByYou;
    const status = message.observerQueuedByYou ? "QUEUED" : message.observingByYou ? "YOU" : `${message.observerCount}/${message.maxObservers}`;
    const action = createElement("button", "yas-lobby-slot-action", observingOrQueued ? "RELEASE" : "CLAIM");
    action.disabled = !observingOrQueued && (claimedByMe || message.observerCount >= message.maxObservers);
    action.addEventListener("click", () => {
      action.disabled = true;
      this.net.send(observingOrQueued ? { type: "releaseObserver" } : { type: "claimObserver" });
    });

    row.append(meta, createElement("div", "yas-lobby-slot-status", status), action);
    return row;
  }

  private renderLobby(message: LobbyMessage): void {
    this.lastLobby = message;
    this.renderHeader(lobbySubtitle(message));

    const isHost = this.net.participantId !== null && this.net.participantId === message.hostParticipantId;
    const claimedByMe = message.slots.some(slot => slot.claimedByYou || slot.queuedByYou);
    const seatedByMe = claimedByMe || message.observingByYou || message.observerQueuedByYou;

    const slotList = createElement("div", "yas-lobby-slots");
    const slotsById = new Map(message.slots.map(slot => [slot.playerId, slot]));
    for (const playerId of LOBBY_SLOT_ORDER) {
      const slot = slotsById.get(playerId);
      if (slot) slotList.appendChild(this.renderSlot(slot, claimedByMe, message.observingByYou || message.observerQueuedByYou));
    }
    slotList.appendChild(this.renderObserverSlot(message, claimedByMe));

    const canEnterWorkshop = isHost && (message.phase === "setup" || (message.phase === "raid" && message.playbackState !== "playing"));
    const enterLabel = !isHost
      ? "WAIT FOR HOST"
      : message.phase === "raid"
        ? "RETURN TO LOBBY"
        : message.phase === "workshop"
          ? "LOBBY OPEN"
          : "ENTER LOBBY";
    const enterBtn = createElement("button", "yas-menu-start", enterLabel);
    enterBtn.disabled = !canEnterWorkshop;
    enterBtn.addEventListener("click", () => this.net.send({ type: "enterWorkshop" }));

    const waitNote = message.phase === "workshop" && !seatedByMe
      ? createElement("div", "yas-menu-queue-warning", "Claim a slot or an observer seat to enter the lobby.")
      : message.phase === "raid" && seatedByMe
        ? createElement("div", "yas-menu-queue-warning", "Raid in progress. Your seat is reserved for the next pull.")
        : null;

    const sessionEl = createElement("div", "yas-menu-session");
    sessionEl.append(createElement("span", "yas-menu-note", "Copy the page URL to invite others."));

    this.panel.append(sessionEl, slotList, enterBtn);
    if (waitNote) this.panel.appendChild(waitNote);
    if (this.notice) this.showError(this.notice);
  }
}
