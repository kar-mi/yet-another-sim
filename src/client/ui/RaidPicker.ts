import type { RaidCategory } from "@model/protocol";
import { el } from "./dom";

export const UNSELECTED_LABEL = "SELECT RAID";

export function categoryForRaidId(categories: RaidCategory[], raidId: string): RaidCategory | null {
  const separator = raidId.indexOf("/");
  const prefix = separator === -1 ? null : raidId.slice(0, separator);
  return (prefix === null ? null : categories.find(cat => cat.id === prefix)) ?? categories[0] ?? null;
}

export function raidLabelForId(categories: RaidCategory[], raidId: string): string {
  for (const category of categories) {
    const raid = category.raids.find(entry => entry.id === raidId);
    if (raid) return raid.name;
  }
  return UNSELECTED_LABEL;
}

export interface RaidPickerOptions {
  categories: RaidCategory[];
  initialRaidId: string;
  enabled: boolean;
  onSelect: (raidId: string) => void;
}

export class RaidPicker {
  readonly button: HTMLButtonElement;
  private readonly raidName = el("span", { className: "yas-raid-open-name" });
  private readonly modal = el("div", { id: "yas-raid-modal" });
  private readonly searchInput = el("input", {
    className: "yas-raid-search",
    type: "search",
    placeholder: "Search raids...",
    ariaLabel: "Search raids",
  });
  private readonly catList = el("div", { className: "yas-raid-cat-list" });
  private readonly raidList = el("div", { className: "yas-raid-raid-list", attrs: { role: "listbox" } });
  private selectedRaidId: string;
  private currentCategory: RaidCategory | null;
  private searchTerm = "";

  constructor(private readonly options: RaidPickerOptions) {
    this.selectedRaidId = options.initialRaidId;
    this.currentCategory = categoryForRaidId(options.categories, this.selectedRaidId);
    this.button = el("button", {
      type: "button",
      className: "yas-raid-open",
      disabled: !options.enabled,
      attrs: { "aria-haspopup": "dialog", "aria-expanded": "false" },
    }, [
      this.raidName,
      el("span", { className: "yas-raid-open-glyph", textContent: "▾" }),
    ]);
    this.modal.style.display = "none";
    this.modal.appendChild(el("div", { className: "yas-raid-modal-panel" }, [
      el("div", { className: "yas-raid-modal-header" }, [
        el("div", { className: "yas-menu-subtitle", textContent: "SELECT RAID" }),
        this.searchInput,
      ]),
      el("div", { className: "yas-raid-modal-body" }, [
        this.catList,
        this.raidList,
      ]),
    ]));

    this.searchInput.addEventListener("input", () => {
      this.searchTerm = this.searchInput.value;
      this.renderCategories();
      this.renderRaids();
    });
    this.button.addEventListener("click", () => this.open());
    this.modal.addEventListener("click", event => { if (event.target === this.modal) this.close(); });
    document.addEventListener("keydown", this.onKeydown);
    document.body.appendChild(this.modal);
    this.updateButtonLabel();
  }

  setRaidId(raidId: string): void {
    this.selectedRaidId = raidId;
    this.currentCategory = categoryForRaidId(this.options.categories, raidId);
    this.updateButtonLabel();
    if (!this.isOpen) return;
    this.renderCategories();
    this.renderRaids();
  }

  setEnabled(enabled: boolean): void {
    this.button.disabled = !enabled;
    if (!enabled) this.close();
  }

  dispose(): void {
    document.removeEventListener("keydown", this.onKeydown);
    this.modal.remove();
  }

  private get isOpen(): boolean {
    return this.modal.style.display !== "none";
  }

  private open(): void {
    if (this.button.disabled) return;
    this.searchTerm = "";
    this.searchInput.value = "";
    this.currentCategory = categoryForRaidId(this.options.categories, this.selectedRaidId);
    this.renderCategories();
    this.renderRaids();
    this.modal.style.display = "flex";
    this.button.setAttribute("aria-expanded", "true");
    this.searchInput.focus();
  }

  private close(): void {
    this.modal.style.display = "none";
    this.button.setAttribute("aria-expanded", "false");
    this.button.blur();
  }

  private readonly onKeydown = (event: KeyboardEvent): void => {
    if (event.key === "Escape" && this.isOpen) this.close();
  };

  private updateButtonLabel(): void {
    this.raidName.textContent = raidLabelForId(this.options.categories, this.selectedRaidId);
  }

  private renderCategories(): void {
    const normalizedSearch = this.searchTerm.trim().toLowerCase();
    this.catList.replaceChildren();
    for (const category of this.options.categories) {
      const hasMatch = normalizedSearch === ""
        || category.name.toLowerCase().includes(normalizedSearch)
        || category.raids.some(raid => raid.name.toLowerCase().includes(normalizedSearch));
      const row = el("button", { type: "button", className: "yas-raid-cat-option" }, [
        el("div", { className: "yas-raid-cat-name", textContent: category.name }),
        el("div", { className: "yas-raid-cat-desc", textContent: category.description }),
      ]);
      row.classList.toggle("is-active", normalizedSearch === "" && category.id === this.currentCategory?.id);
      row.classList.toggle("is-dim", normalizedSearch !== "" && !hasMatch);
      row.addEventListener("click", () => {
        this.searchTerm = "";
        this.searchInput.value = "";
        this.currentCategory = category;
        this.renderCategories();
        this.renderRaids();
      });
      this.catList.appendChild(row);
    }
  }

  private renderRaids(): void {
    const normalizedSearch = this.searchTerm.trim().toLowerCase();
    const active = this.currentCategory;
    const matches = normalizedSearch === "" && active
      ? active.raids.map(raid => ({ category: active, raid }))
      : this.options.categories.flatMap(category => category.raids
        .filter(raid => raid.name.toLowerCase().includes(normalizedSearch) || category.name.toLowerCase().includes(normalizedSearch))
        .map(raid => ({ category, raid })));
    this.raidList.replaceChildren();
    if (matches.length === 0) {
      this.raidList.appendChild(el("div", { className: "yas-raid-empty", textContent: "No raids match" }));
      return;
    }
    for (const { category, raid } of matches) {
      const row = el("button", {
        type: "button",
        className: "yas-raid-raid-option",
        attrs: { role: "option", "aria-selected": String(raid.id === this.selectedRaidId) },
      }, [
        el("span", { className: "yas-raid-raid-name", textContent: raid.name }),
        el("span", { className: "yas-raid-raid-cat", textContent: category.name }),
      ]);
      row.classList.toggle("is-active", raid.id === this.selectedRaidId);
      row.addEventListener("click", () => {
        this.close();
        if (raid.id !== this.selectedRaidId) this.options.onSelect(raid.id);
      });
      this.raidList.appendChild(row);
    }
  }
}
