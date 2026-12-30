import type { PlaybackState } from "@model/protocol";
import type { Player, World } from "@model/types";
import type { ControllerType, Settings } from "../settings";
import type { WorldRenderKeys } from "../worldRenderKeys";
import { ChatBox } from "./ChatBox";
import { createElement, el } from "./dom";
import { BossCastPanel, TargetCastBar } from "./hud/CastBars";
import { ConnectionStats } from "./hud/ConnectionStats";
import { DEBUG_ENABLED } from "./hud/debug";
import { Hotbar, type HotbarInput } from "./hud/Hotbar";
import { PartyList } from "./hud/PartyList";
import { BuffBar, DebuffTracker, ResourcePanel, type SelfToggleInput } from "./hud/PlayerPanel";
import { PositionHelper, type DebugPosition } from "./hud/PositionHelper";
import { PullStatus, SpectateBanner } from "./hud/PullStatus";
import type { HudLayoutManager } from "./HudLayoutManager";
import { buildCastCandidates } from "./hudPresentation";
import { Minimap } from "./Minimap";

export type HudInput = HotbarInput & SelfToggleInput;

export class HudOverlay {
  private readonly minimap = new Minimap(minimapZoom => this.changeSettings({ minimapZoom }));
  private readonly chat = new ChatBox();
  private readonly status = new PullStatus();
  private readonly stats = new ConnectionStats();
  private readonly targetCast = new TargetCastBar();
  private readonly spectateBanner: SpectateBanner;
  private readonly party: PartyList;
  private readonly hotbar: Hotbar;
  private readonly buffs: BuffBar;
  private readonly debuffs: DebuffTracker;
  private readonly resources: ResourcePanel;
  private readonly bossCasts: BossCastPanel;
  private readonly positionHelper: PositionHelper | null;
  private readonly sessionEl: HTMLElement;
  private readonly layoutGroups: Parameters<HudLayoutManager["register"]>[];
  private currentSettings!: Settings;

  constructor(
    sessionId: string,
    localPlayerId: string | null,
    private readonly onSettingsChange: (settings: Partial<Settings>) => void,
    onSpectate: (id: string) => void,
    onDebugPosition: (position: DebugPosition) => void,
    private readonly hudLayout: HudLayoutManager,
    input: HudInput,
  ) {
    const template = document.querySelector<HTMLTemplateElement>("#yas-hud-template")!;
    const root = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
    const group = (id: string) => root.querySelector<HTMLDivElement>(`[data-hud-group="${id}"]`)!;

    this.spectateBanner = new SpectateBanner(localPlayerId);
    this.party = new PartyList(localPlayerId, onSpectate);
    this.hotbar = new Hotbar(group("hotbar"), input, hotbarMode => {
      this.changeSettings({ hotbarMode });
      this.applySettings(this.currentSettings);
    });
    this.buffs = new BuffBar(group("buffs"));
    this.debuffs = new DebuffTracker(group("debuffs"));
    this.resources = new ResourcePanel(group("resources"), input);
    this.bossCasts = new BossCastPanel(group("bosscasts"));
    const positionHelperEl = root.querySelector<HTMLElement>(".yas-position-helper")!;
    this.positionHelper = DEBUG_ENABLED ? new PositionHelper(positionHelperEl, onDebugPosition) : null;
    if (!DEBUG_ENABLED) positionHelperEl.remove();
    this.sessionEl = el("div", { id: "yas-session-id" }, [
      createElement("span", "yas-session-label", "SESSION"),
      createElement("span", "yas-session-val", sessionId),
    ]);

    document.body.append(
      this.status.bannerEl,
      this.spectateBanner.element,
      this.sessionEl,
      this.status.timerEl,
      this.stats.element,
      this.chat.element,
      this.party.element,
      this.targetCast.element,
      ...Array.from(root.children),
      this.minimap.element,
    );

    this.layoutGroups = [
      ["party", this.party.element],
      ["hotbar", this.hotbar.element],
      ["buffs", this.buffs.element],
      ["debuffs", this.debuffs.element],
      ["resources", this.resources.element],
      ["targetcast", this.targetCast.element],
      ["bosscasts", this.bossCasts.element],
      ["timer", this.status.timerEl],
      ["fps", this.stats.element],
      ["chat", this.chat.element],
      ["minimap", this.minimap.element],
    ];
    for (const [id, element] of this.layoutGroups) this.hudLayout.register(id, element);
  }

  applySettings(settings: Settings): void {
    this.currentSettings = { ...settings };
    this.minimap.setZoom(settings.minimapZoom);
    this.hotbar.applySettings(this.currentSettings);
  }

  setPlaybackState(state: PlaybackState): void {
    this.status.setPlaybackState(state);
  }

  setControllerType(type: ControllerType): void {
    this.hotbar.setControllerType(type);
  }

  setFps(fps: number, now: number): void {
    this.stats.setFps(fps, now);
  }

  setPing(ms: number): void {
    this.stats.setPing(ms);
  }

  addSystemMessage(at: number, text: string): void {
    this.chat.addSystem(at, text);
  }

  markSpectating(id: string | null): void {
    this.party.markSpectating(id);
  }

  sync(world: World, player: Player | undefined, renderKeys: WorldRenderKeys): void {
    this.minimap.sync(world, player, renderKeys);
    this.positionHelper?.sync(world, player);
    this.chat.sync(world);
    this.status.sync(world);
    this.spectateBanner.sync(player);
    this.party.sync(world);

    const casts = buildCastCandidates(world);
    this.targetCast.sync(player?.targetBossId ?? world.bosses[0]?.id, casts, world.time);
    this.bossCasts.sync(world.bosses, casts, world.time);

    this.resources.sync(player);
    if (!player) return;
    this.debuffs.sync(player, world.time);
    this.buffs.sync(player, world.time);
    this.hotbar.sync(player, world.time);
  }

  dispose(): void {
    this.hudLayout.exitEditMode();
    for (const [id] of this.layoutGroups) this.hudLayout.unregister(id);
    this.minimap.dispose();
    this.status.dispose();
    this.sessionEl.remove();
    for (const part of [
      this.spectateBanner, this.stats, this.chat, this.party, this.targetCast,
      this.hotbar, this.buffs, this.debuffs, this.resources, this.bossCasts,
    ]) part.element.remove();
  }

  private changeSettings(next: Partial<Settings>): void {
    this.currentSettings = { ...this.currentSettings, ...next };
    this.onSettingsChange(next);
  }
}
