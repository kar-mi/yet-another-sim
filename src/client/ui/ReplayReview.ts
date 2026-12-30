import type { ReplayInsights } from "@model/replay";
import {
  buildRows, damageLabel, eventSeekTick, matchesFilter, rowLabel, sectionSeekTick, ticksToLabel,
  type ReplayFilter, type ReviewRow,
} from "../replayReviewModel";
import { Dropdown } from "./Dropdown";
import { el } from "./dom";
import type { HudLayoutManager } from "./HudLayoutManager";

export type ReplayReviewControls = {
  duration: () => number;
  currentTick: () => number;
  pause: () => void;
  seek: (tick: number) => void;
  spectate: (playerId: string) => void;
  canSeek?: boolean;
};

const FILTERS: readonly (readonly [ReplayFilter, string])[] = [
  ["all", "ALL"],
  ["deaths", "DEATHS"],
  ["hits", "AVOIDABLE HITS"],
];

export class ReplayReview {
  readonly sections: HTMLElement | null;
  private readonly rows: ReviewRow[];
  private readonly rowsById: Map<string, ReviewRow>;
  private readonly sectionNameById: Map<string, string>;
  private readonly rowElements = new Map<string, HTMLElement>();
  private readonly filterButtons = new Map<ReplayFilter, HTMLButtonElement>();
  private readonly list = el("div", { className: "yas-review-list", attrs: { role: "list" } });
  private readonly panel: HTMLElement;
  private readonly playerFilter: Dropdown;
  private readonly sectionPicker: Dropdown | null;
  private readonly state = { filter: "all" as ReplayFilter, playerId: "", query: "" };
  private selectedId: string | null = null;
  private position = 0;
  private scrollOnNextRender = false;

  constructor(
    private readonly insights: ReplayInsights,
    private readonly controls: ReplayReviewControls,
    private readonly hudLayout: HudLayoutManager,
  ) {
    this.rows = buildRows(insights.events);
    this.rowsById = new Map(this.rows.map(row => [row.id, row]));
    this.sectionNameById = new Map(insights.sections.map(section => [section.id, section.name]));

    const search = el("input", {
      className: "yas-review-search",
      type: "search",
      placeholder: "Search player, source, section...",
      ariaLabel: "Search replay events",
    });
    search.addEventListener("input", () => { this.state.query = search.value.trim().toLowerCase(); this.render(); });

    this.playerFilter = new Dropdown({
      ariaLabel: "Filter by party member",
      placeholder: "All party members",
      className: "yas-review-player",
      options: [
        { value: "", label: "All party members" },
        ...insights.players.map(player => ({ value: player.id, label: player.label })),
      ],
      onSelect: playerId => { this.state.playerId = playerId; this.render(); },
    });

    const dragHandle = el("div", {
      className: "yas-hud-drag-handle",
      title: "Drag to move",
      attrs: { "aria-hidden": "true" },
    });
    this.panel = el("div", { id: "yas-replay-review" }, [
      dragHandle,
      el("span", { className: "yas-session-label", textContent: "EVENTS" }),
      search,
      this.createFilterRow(),
      this.playerFilter.element,
      this.list,
    ]);
    document.body.appendChild(this.panel);
    hudLayout.register("replayevents", this.panel, { dragHandle });

    this.sectionPicker = controls.canSeek !== false && insights.sections.length > 0 ? this.createSectionPicker() : null;
    this.sections = this.sectionPicker?.element ?? null;
    this.render();
  }

  setPosition(tick: number): void {
    if (tick === this.position) return;
    this.position = tick;
    this.applyHighlight();
  }

  dispose(): void {
    this.playerFilter.dispose();
    this.sectionPicker?.dispose();
    this.hudLayout.unregister("replayevents");
    this.panel.remove();
  }

  private createFilterRow(): HTMLElement {
    for (const [value, text] of FILTERS) {
      const button = el("button", { type: "button", className: "yas-review-chip", textContent: text });
      button.addEventListener("click", () => { this.state.filter = value; this.render(); });
      this.filterButtons.set(value, button);
    }
    return el("div", {
      className: "yas-review-filters",
      attrs: { role: "group", "aria-label": "Event filter" },
    }, [...this.filterButtons.values()]);
  }

  private createSectionPicker(): Dropdown {
    const { sections } = this.insights;
    const picker = new Dropdown({
      ariaLabel: "Jump to mechanic section",
      placeholder: "Jump to mechanic...",
      className: "yas-review-sections",
      options: sections.map((section, index) => ({
        value: String(index),
        label: `${ticksToLabel(Math.round(section.t * 60))}  ${section.name}`,
      })),
      onSelect: value => {
        picker.setValue("");
        const section = sections[Number(value)];
        if (!section) return;
        this.controls.pause();
        this.controls.seek(sectionSeekTick(section, this.controls.duration()));
      },
    });
    return picker;
  }

  private select(row: ReviewRow): void {
    this.selectedId = row.id;
    this.scrollOnNextRender = true;
    this.controls.pause();
    this.controls.spectate(row.playerId);
    this.controls.seek(eventSeekTick(row.tick));
    this.render();
  }

  private emptyMessage(visible: ReviewRow[]): string | null {
    if (this.rows.length === 0) return "No deaths or avoidable hits in this pull.";
    if (visible.length === 0) return "No events match";
    return null;
  }

  private renderList(visible: ReviewRow[]): void {
    this.rowElements.clear();
    this.list.replaceChildren();
    const empty = this.emptyMessage(visible);
    if (empty !== null) {
      this.list.appendChild(el("div", { className: "yas-raid-empty", textContent: empty }));
      return;
    }
    for (const row of visible) {
      const damage = damageLabel(row);
      const meta = [row.playerLabel, rowLabel(row), damage].filter(Boolean).join(" · ");
      const button = el("button", {
        type: "button",
        className: `yas-review-row${row.isDeath ? " is-death" : ""}`,
        attrs: { role: "listitem", "aria-label": `${ticksToLabel(row.tick)} ${row.sourceName} — ${meta}` },
      }, [
        el("span", { className: "yas-review-row-time", textContent: ticksToLabel(row.tick) }),
        el("span", { className: "yas-review-row-icon", textContent: row.isDeath ? "☠" : "⚠", attrs: { "aria-hidden": "true" } }),
        el("div", { className: "yas-review-row-body" }, [
          el("span", { className: "yas-review-row-source", textContent: row.sourceName }),
          el("span", { className: "yas-review-row-meta", textContent: meta }),
        ]),
      ]);
      button.addEventListener("click", () => this.select(row));
      this.rowElements.set(row.id, button);
      this.list.appendChild(button);
    }
  }

  private applyHighlight(): void {
    for (const [id, element] of this.rowElements) {
      const row = this.rowsById.get(id);
      element.classList.toggle("is-selected", id === this.selectedId);
      element.classList.toggle("is-current", row !== undefined && row.tick === this.position);
    }
  }

  private render(): void {
    for (const [value, button] of this.filterButtons) button.classList.toggle("is-active", this.state.filter === value);
    this.renderList(this.rows.filter(row => matchesFilter(row, this.state, this.sectionNameById)));
    this.applyHighlight();
    if (this.scrollOnNextRender && this.selectedId !== null) {
      this.rowElements.get(this.selectedId)?.scrollIntoView({ block: "nearest" });
      this.scrollOnNextRender = false;
    }
  }
}
