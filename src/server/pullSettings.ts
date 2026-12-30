import type { BotPatternOption } from "@model/protocol";
import type { World } from "@model/types";
import { WAYMARK_PRESETS } from "@model/waymarkPresets";
import { makeSeed } from "@shared/rng";
import type { RngConstraints } from "../engine/preRoll";
import type { RaidDef } from "../engine/schema/raidSchema";
import { describeDecisions } from "../engine/seedSearch";
import { createWorld } from "../engine/world";

function botPatternOptionsFor(raid: RaidDef): BotPatternOption[] {
  if (raid.botPatternOptions) return raid.botPatternOptions.map(option => ({ id: option.id, name: option.name }));
  if (raid.botPatterns) return [{ id: "default", name: "Default" }];
  return [];
}

function sameConstraints(a: RngConstraints, b: RngConstraints): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key]);
}

export class PullSettings {
  botsInvincible = false;
  botsInvisible = false;
  private rngConstraints: RngConstraints = {};
  private waymarkPresetId: string | null = null;
  private hintsEnabled = false;
  private botPatternId: string | null;
  private lastSeed: number | null = null;

  constructor(private selectedRaidId: string, private selectedRaid: RaidDef) {
    this.botPatternId = botPatternOptionsFor(selectedRaid)[0]?.id ?? null;
  }

  get raidId(): string {
    return this.selectedRaidId;
  }

  get raid(): RaidDef {
    return this.selectedRaid;
  }

  selectRaid(raidId: string, raid: RaidDef): void {
    this.selectedRaidId = raidId;
    this.selectedRaid = raid;
    this.rngConstraints = {};
    this.waymarkPresetId = null;
    this.botPatternId = botPatternOptionsFor(raid)[0]?.id ?? null;
  }

  setBotPattern(patternId: string, raid: RaidDef): boolean {
    if (!botPatternOptionsFor(this.selectedRaid).some(option => option.id === patternId)) return false;
    this.selectedRaid = raid;
    this.botPatternId = patternId;
    return true;
  }

  setRngConstraints(constraints: RngConstraints): { changed: boolean } {
    if (sameConstraints(constraints, this.rngConstraints)) return { changed: false };
    this.rngConstraints = constraints;
    return { changed: true };
  }

  setWaymarkPreset(presetId: string | null): { changed: boolean } {
    const changed = presetId !== this.waymarkPresetId;
    this.waymarkPresetId = presetId;
    return { changed };
  }

  setHintsEnabled(enabled: boolean): { changed: boolean } {
    const changed = enabled !== this.hintsEnabled;
    this.hintsEnabled = enabled;
    return { changed };
  }

  buildWorld(raid: RaidDef, isHuman: (playerId: string) => boolean): World {
    let seed = makeSeed();
    if (seed === this.lastSeed) seed = (seed + 1) >>> 0;
    this.lastSeed = seed;
    const world = createWorld(raid, seed, this.rngConstraints);
    return {
      ...world,
      botsInvisible: this.botsInvisible,
      waymarks: WAYMARK_PRESETS.find(preset => preset.id === this.waymarkPresetId)?.marks ?? world.waymarks,
      hints: this.hintsEnabled ? world.hints : [],
      players: world.players.map(player => ({ ...player, control: isHuman(player.id) ? "human" : "bot" })),
    };
  }

  withSlotControls(world: World, isHuman: (playerId: string) => boolean): World {
    return {
      ...world,
      players: world.players.map(player => {
        const control = isHuman(player.id) ? "human" : "bot";
        return {
          ...player,
          control,
          cooldownsDisabled: control === player.control ? player.cooldownsDisabled : false,
          invincible: control === "bot" ? this.botsInvincible : player.control === "bot" ? false : player.invincible,
        };
      }),
    };
  }

  withBotInvincibility(world: World): World {
    return {
      ...world,
      players: world.players.map(player => (
        player.control === "bot" ? { ...player, invincible: this.botsInvincible } : player
      )),
    };
  }

  lobbyFields() {
    return {
      selectedRaidId: this.selectedRaidId,
      rngConstraints: { ...this.rngConstraints },
      rngDecisions: describeDecisions(this.selectedRaid),
      waymarkPresetId: this.waymarkPresetId,
      hintsEnabled: this.hintsEnabled,
      botPatternOptions: botPatternOptionsFor(this.selectedRaid),
      botPatternId: this.botPatternId,
      botsInvincible: this.botsInvincible,
      botsInvisible: this.botsInvisible,
    };
  }
}
