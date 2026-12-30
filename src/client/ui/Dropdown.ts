import { el } from "./dom";

export type DropdownOption = { value: string; label: string };

export interface DropdownConfig {
  ariaLabel: string;
  placeholder: string;
  options: DropdownOption[];
  onSelect: (value: string) => void;
  className?: string;
}

export class Dropdown {
  readonly element: HTMLElement;
  private readonly labelEl: HTMLElement;
  private readonly trigger: HTMLButtonElement;
  private readonly menu: HTMLElement;
  private readonly optionEls: HTMLButtonElement[];
  private isOpen = false;

  constructor(private readonly config: DropdownConfig) {
    this.labelEl = el("span", { className: "yas-dropdown-label", textContent: config.placeholder });
    this.trigger = el("button", {
      type: "button",
      className: "yas-dropdown-trigger",
      attrs: { "aria-haspopup": "listbox", "aria-expanded": "false", "aria-label": config.ariaLabel },
    }, [this.labelEl, el("span", { className: "yas-dropdown-glyph", textContent: "▾", attrs: { "aria-hidden": "true" } })]);
    this.optionEls = config.options.map(option => this.createOption(option));
    this.menu = el("div", { className: "yas-dropdown-menu", hidden: true, attrs: { role: "listbox" } }, this.optionEls);
    this.element = el("div", {
      className: config.className ? `yas-dropdown ${config.className}` : "yas-dropdown",
    }, [this.trigger, this.menu]);

    this.trigger.addEventListener("click", () => {
      this.setOpen(!this.isOpen);
      if (this.isOpen) this.optionEls[0]?.focus();
    });
    this.setValue("");
  }

  setValue(value: string): void {
    const selected = this.config.options.find(option => option.value === value);
    this.labelEl.textContent = selected?.label ?? this.config.placeholder;
    for (const [index, button] of this.optionEls.entries()) {
      const isActive = this.config.options[index]!.value === value;
      button.classList.toggle("is-active", isActive);
      button.setAttribute("aria-selected", String(isActive));
    }
  }

  dispose(): void {
    this.setOpen(false);
    this.element.remove();
  }

  private createOption(option: DropdownOption): HTMLButtonElement {
    const button = el("button", {
      type: "button",
      className: "yas-dropdown-option",
      textContent: option.label,
      attrs: { role: "option", "aria-selected": "false" },
    });
    button.addEventListener("click", () => {
      this.setValue(option.value);
      this.setOpen(false);
      this.trigger.focus();
      this.config.onSelect(option.value);
    });
    return button;
  }

  private setOpen(open: boolean): void {
    if (this.isOpen === open) return;
    this.isOpen = open;
    this.menu.hidden = !open;
    this.element.classList.toggle("is-open", open);
    this.trigger.setAttribute("aria-expanded", String(open));
    if (open) {
      document.addEventListener("pointerdown", this.onPointerDown);
      document.addEventListener("keydown", this.onKeyDown);
    } else {
      document.removeEventListener("pointerdown", this.onPointerDown);
      document.removeEventListener("keydown", this.onKeyDown);
    }
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (!this.element.contains(event.target as Node)) this.setOpen(false);
  };

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === "Escape") {
      this.setOpen(false);
      this.trigger.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const focused = this.optionEls.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = focused === -1 ? (step === 1 ? 0 : this.optionEls.length - 1) : focused + step;
    this.optionEls[Math.max(0, Math.min(this.optionEls.length - 1, next))]?.focus();
  };
}
