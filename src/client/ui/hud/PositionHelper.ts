import type { Player, World } from "@model/types";
import {
  combinePositionFrames,
  invertFramePosition,
  positionFrameOptions,
  type PositionFrameOption,
} from "../../frameReadout";
import { el } from "../dom";

export type DebugPosition = { playerId: string; x: number; y: number; z: number };

export class PositionHelper {
  private readonly frameBtn: HTMLButtonElement;
  private readonly modalEl: HTMLElement;
  private readonly optionsEl: HTMLElement;
  private readonly readoutEl: HTMLElement;
  private options: PositionFrameOption[] = [];
  private selectedKeys = new Set<string>();
  private signature = "";
  private player: Player | null = null;
  private world: World | null = null;

  constructor(element: HTMLElement, private readonly onPosition: (position: DebugPosition) => void) {
    this.frameBtn = element.querySelector<HTMLButtonElement>(".yas-position-frame")!;
    this.modalEl = element.querySelector<HTMLElement>(".yas-position-frame-modal")!;
    this.optionsEl = element.querySelector<HTMLElement>(".yas-position-frame-options")!;
    this.readoutEl = element.querySelector<HTMLElement>(".yas-position-readout")!;
    element.querySelector(".yas-hotbar-debug")!.addEventListener("click", () => this.readPosition());
    this.frameBtn.addEventListener("click", () => { this.modalEl.hidden = !this.modalEl.hidden; });
    element.querySelector(".yas-position-frame-done")!.addEventListener("click", () => { this.modalEl.hidden = true; });
    this.readoutEl.addEventListener("click", () => {
      const text = this.readoutEl.textContent;
      if (text) void navigator.clipboard.writeText(text);
    });
  }

  sync(world: World, player: Player | undefined): void {
    this.world = world;
    this.player = player ?? null;
    if (!player) return;
    this.options = positionFrameOptions(world, player);
    const signature = this.options.map(option => `${option.key}:${option.north ? "1" : "0"}`).join("|");
    if (signature === this.signature) return;
    this.signature = signature;

    const selectable = new Set(this.options
      .filter(option => option.key === "world" || option.north)
      .map(option => option.key));
    this.selectedKeys = new Set([...this.selectedKeys].filter(key => selectable.has(key)));
    if (this.selectedKeys.size === 0) this.selectedKeys.add("world");

    this.optionsEl.replaceChildren(...this.options.map(option => this.buildOption(option)));
    this.syncPicker();
  }

  private buildOption(option: PositionFrameOption): HTMLLabelElement {
    const input = el("input", { type: "checkbox", value: option.key, disabled: option.key !== "world" && !option.north });
    input.addEventListener("change", () => {
      if (input.checked) this.select(option);
      else this.selectedKeys.delete(option.key);
      if (this.selectedKeys.size === 0) this.selectedKeys.add("world");
      this.syncPicker();
    });
    return el("label", { className: "yas-position-frame-option" }, [input, el("span", { textContent: option.label })]);
  }

  private select(option: PositionFrameOption): void {
    if (!option.refs) {
      this.selectedKeys = new Set([option.key]);
      return;
    }
    for (const key of this.selectedKeys) {
      if (!this.options.find(candidate => candidate.key === key)?.refs) this.selectedKeys.delete(key);
    }
    this.selectedKeys.add(option.key);
  }

  private syncPicker(): void {
    for (const input of this.optionsEl.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
      input.checked = this.selectedKeys.has(input.value);
    }
    const selected = this.options.filter(option => this.selectedKeys.has(option.key));
    this.frameBtn.textContent = selected.length === 1 ? selected[0]!.label : `${selected.length} frames selected`;
  }

  private readPosition(): void {
    if (!this.player || !this.world) return;
    this.readoutEl.textContent = this.describe(this.player, this.world);
    this.readoutEl.classList.add("is-visible");
    this.onPosition({
      playerId: this.player.id,
      x: Number(this.player.pos.x.toFixed(3)),
      y: Number(this.player.y.toFixed(3)),
      z: Number(this.player.pos.z.toFixed(3)),
    });
  }

  private describe(player: Player, world: World): string {
    const selected = [...this.selectedKeys]
      .map(key => this.options.find(option => option.key === key))
      .filter((option): option is PositionFrameOption => option !== undefined);
    const frame = selected.length > 1
      ? combinePositionFrames(selected, world)
      : selected[0] ?? this.options[0];
    const worldLine = `world  { x: ${player.pos.x.toFixed(3)}, z: ${player.pos.z.toFixed(3)} }`;
    if (frame?.north) {
      const readout = invertFramePosition(player.pos, frame.north, frame.rightSign);
      return [
        frame.descriptor ?? frame.label,
        worldLine,
        `r/z    { r: ${readout.r.toFixed(3)}, z: ${readout.z.toFixed(3)} }`,
        `polar  { dist: ${readout.dist.toFixed(3)}, angleDeg: ${readout.angleDeg.toFixed(1)} }`,
      ].join("\n");
    }
    if (frame?.key === "world") return worldLine;
    if (selected.length > 1 && !frame) return `selected frames cannot be combined\n${worldLine}`;
    return `${frame?.descriptor ?? frame?.label ?? "frame"}\nframe unavailable\n${worldLine}`;
  }
}
