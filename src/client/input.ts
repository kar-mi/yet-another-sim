import type { Intent } from "@model/types";
import { normalize, shortestAngleDelta, normalizeAngle, type Vec2 } from "@shared/math";
import {
  CONTROLLER_FACE_BUTTONS,
  CONTROLLER_DPAD_BUTTONS,
  DEFAULT_CONTROLLER_BINDINGS,
} from "./actions";
import type {
  ActionId,
  ControllerBindings,
  ControllerCombo,
  ControllerButtonId,
  ControllerDpadButton,
  ControllerFaceButton,
  ControllerModifier,
} from "./actions";
import { DEFAULT_BINDINGS } from "./settings";
import type { KeyBindings, ControllerType, Settings } from "./settings";

const STANDARD_TURN_RATE = 2.6;
const CAMERA_FOLLOW_RATE = 4;

function relMove(st: number, f: number, ang: number): Vec2 {
  const c = Math.cos(ang), s = Math.sin(ang);
  return normalize({ x: st * c + f * s, z: -st * s + f * c });
}

function applyDeadzone(v: number, dz: number): number {
  return Math.abs(v) < dz ? 0 : v;
}

function detectType(gp: Gamepad): ControllerType {
  const id = gp.id.toLowerCase();
  if (id.includes('dualsense') || id.includes('playstation') || id.includes('054c')) return 'ps5';
  if (id.includes('nintendo') || id.includes('pro controller') || id.includes('057e')) return 'nintendo';
  if (id.includes('xbox') || id.includes('xinput') || id.includes('045e')) return 'xbox';
  return 'unknown';
}

function isPs5NonStandard(gp: Gamepad): boolean {
  return detectType(gp) === 'ps5' && gp.mapping !== 'standard';
}

const FACE_INDEX_STANDARD: Record<ControllerFaceButton, number> = {
  faceBottom: 0, faceRight: 1, faceLeft: 2, faceTop: 3,
};
const FACE_INDEX_PS5: Record<ControllerFaceButton, number> = {
  faceLeft: 0, faceBottom: 1, faceRight: 2, faceTop: 3,
};
const DPAD_INDEX: Record<ControllerDpadButton, number> = {
  dpadUp: 12, dpadDown: 13, dpadLeft: 14, dpadRight: 15,
};
const MODIFIER_INDEX: Record<"LT" | "RT" | "LB" | "RB", number> = {
  LB: 4, RB: 5, LT: 6, RT: 7,
};
const MODIFIER_PRIORITY = ["LT", "RT", "LB", "RB"] as const;
const ALL_BUTTONS: readonly ControllerButtonId[] = [...CONTROLLER_FACE_BUTTONS, ...CONTROLLER_DPAD_BUTTONS];

function physicalIndex(button: ControllerButtonId, gp: Gamepad): number {
  if (button in DPAD_INDEX) return DPAD_INDEX[button as ControllerDpadButton];
  const map = isPs5NonStandard(gp) ? FACE_INDEX_PS5 : FACE_INDEX_STANDARD;
  return map[button as ControllerFaceButton];
}

function activeModifier(gp: Gamepad): ControllerModifier {
  for (const m of MODIFIER_PRIORITY) {
    if ((gp.buttons[MODIFIER_INDEX[m]]?.value ?? 0) > 0.5) return m;
  }
  return "none";
}

type ControllerInfo = { index: number; name: string; type: ControllerType };
type GamepadSource = () => readonly (Gamepad | null)[];

export class InputController {
  private readonly keys = new Set<string>();
  private jumpPressed = false;
  private sprintPressed = false;
  private antiKbPressed = false;
  private provokePressed = false;
  private swapTargetPressed = false;
  private invincibilityToggled = false;
  private cooldownsToggled = false;
  private keyBindings: KeyBindings = { ...DEFAULT_BINDINGS };
  private controllerBindings: ControllerBindings = { ...DEFAULT_CONTROLLER_BINDINGS };
  private prevButtons: boolean[] = [];
  private controllerDeadzone = 0.15;
  private selectedGamepadIndex: number | null = null;
  private controlScheme: Settings["controlScheme"] = "legacy";
  private standardFacing = 0;
  private standardFacingSynced = false;
  private keyboardCameraPan = 0;
  private oneShotSink: (() => void) | null = null;
  private cachedPads: ReturnType<GamepadSource> | null = null;
  private inputSuppressed = false;

  constructor(
    private readonly keySource: EventTarget = window,
    private readonly readGamepads: GamepadSource = () => navigator.getGamepads(),
  ) {}

  getActiveModifier(): ControllerModifier {
    const gp = this.getGamepad();
    return gp ? activeModifier(gp) : "none";
  }

  readControllerCombo(): ControllerCombo | null {
    const gp = this.getGamepad();
    if (!gp) return null;
    const modifier = activeModifier(gp);
    for (const button of ALL_BUTTONS) {
      if (gp.buttons[physicalIndex(button, gp)]?.pressed) return { modifier, button };
    }
    return null;
  }

  getControllerInfo(): ControllerInfo | null {
    const gp = this.getGamepad();
    if (!gp) return null;
    return { index: gp.index, name: gp.id, type: detectType(gp) };
  }

  listControllers(): ControllerInfo[] {
    const out: ControllerInfo[] = [];
    for (const gp of this.readGamepads()) {
      if (gp) out.push({ index: gp.index, name: gp.id, type: detectType(gp) });
    }
    return out;
  }

  setActiveGamepad(index: number | null): void {
    this.selectedGamepadIndex = index;
    this.prevButtons.length = 0;
    this.cachedPads = null;
  }

  setKeyBindings(kb: KeyBindings): void {
    this.keyBindings = kb;
  }

  setControllerBindings(cb: ControllerBindings): void {
    this.controllerBindings = cb;
  }

  setControllerDeadzone(dz: number): void {
    this.controllerDeadzone = dz;
  }

  setControlScheme(scheme: Settings["controlScheme"]): void {
    this.controlScheme = scheme;
    this.standardFacingSynced = false;
  }

  setOneShotSink(fn: (() => void) | null): void {
    this.oneShotSink = fn;
  }

  getKeyboardCameraPan(): number {
    return this.keyboardCameraPan;
  }

  getRightStick(): { x: number; y: number } {
    const gp = this.inputSuppressed ? null : this.getGamepad();
    if (!gp) return { x: 0, y: 0 };
    const yAxis = detectType(gp) === 'ps5' && gp.mapping !== 'standard' ? 5 : 3;
    return {
      x: applyDeadzone(gp.axes[2] ?? 0, this.controllerDeadzone),
      y: applyDeadzone(gp.axes[yAxis] ?? 0, this.controllerDeadzone),
    };
  }

  toggleCooldowns(): void {
    this.cooldownsToggled = true;
    this.oneShotSink?.();
  }

  toggleInvincibility(): void {
    this.invincibilityToggled = true;
    this.oneShotSink?.();
  }

  triggerAction(actionId: ActionId): void {
    switch (actionId) {
      case "jump":
        this.jumpPressed = true;
        break;
      case "sprint":
        this.sprintPressed = true;
        break;
      case "antiKnockback":
        this.antiKbPressed = true;
        break;
      case "provoke":
        this.provokePressed = true;
        break;
      case "swapTarget":
        this.swapTargetPressed = true;
        break;
    }
  }

  setGameplayInputSuppressed(suppressed: boolean): void {
    this.inputSuppressed = suppressed;
  }

  attach(): void {
    this.keySource.addEventListener("keydown", this.onKeyDown);
    this.keySource.addEventListener("keyup", this.onKeyUp);
  }

  detach(): void {
    this.keySource.removeEventListener("keydown", this.onKeyDown);
    this.keySource.removeEventListener("keyup", this.onKeyUp);
  }

  private readonly onKeyDown = (event: Event): void => {
    const e = event as KeyboardEvent;
    let fired = false;
    this.keys.add(e.code);
    if (e.code === this.keyBindings.jump && !e.repeat) {
      this.jumpPressed = true;
      fired = true;
      e.preventDefault();
    }
    if (e.code === this.keyBindings.sprint && !e.repeat) {
      this.sprintPressed = true;
      fired = true;
    }
    if (e.code === this.keyBindings.antiKnockback && !e.repeat) {
      this.antiKbPressed = true;
      fired = true;
    }
    if (e.code === this.keyBindings.provoke && !e.repeat) {
      this.provokePressed = true;
      fired = true;
    }
    if (e.code === this.keyBindings.swapTarget && !e.repeat) {
      this.swapTargetPressed = true;
      fired = true;
      e.preventDefault();
    }
    if (fired) this.oneShotSink?.();
  };

  private readonly onKeyUp = (event: Event): void => {
    this.keys.delete((event as KeyboardEvent).code);
  };

  getIntent(cameraYaw: number, dt: number, mouse: { left: boolean; right: boolean }): Intent {
    this.cachedPads = this.readGamepads();
    if (this.inputSuppressed) {
      this.keys.clear();
      this.jumpPressed = this.sprintPressed = this.antiKbPressed = this.provokePressed = this.swapTargetPressed = false;
      this.invincibilityToggled = false;
      this.cooldownsToggled = false;
      this.keyboardCameraPan = 0;
      const pad = this.getGamepad();
      if (pad) {
        for (let i = 0; i < pad.buttons.length; i++) this.prevButtons[i] = pad.buttons[i].pressed;
        this.prevButtons.length = pad.buttons.length;
      }
      return { move: { x: 0, z: 0 } };
    }
    const jump = this.jumpPressed;
    this.jumpPressed = false;
    const sprint = this.sprintPressed;
    this.sprintPressed = false;
    const antiKnockback = this.antiKbPressed;
    this.antiKbPressed = false;
    const provoke = this.provokePressed;
    this.provokePressed = false;
    const cycleTarget = this.swapTargetPressed || undefined;
    this.swapTargetPressed = false;
    const toggleCooldowns = this.cooldownsToggled || undefined;
    this.cooldownsToggled = false;
    const toggleInvincibility = this.invincibilityToggled || undefined;
    this.invincibilityToggled = false;

    let fb = 0, strafe = 0;
    if (this.keys.has(this.keyBindings.moveForward)) fb += 1;
    if (this.keys.has(this.keyBindings.moveBack)) fb -= 1;
    if (this.keys.has(this.keyBindings.strafeLeft)) strafe -= 1;
    if (this.keys.has(this.keyBindings.strafeRight)) strafe += 1;

    let pan = 0;
    if (this.keys.has(this.keyBindings.cameraPanLeft)) pan -= 1;
    if (this.keys.has(this.keyBindings.cameraPanRight)) pan += 1;

    const gp = this.getGamepad();
    let usingStick = false;
    if (gp) {
      const lx = applyDeadzone(gp.axes[0] ?? 0, this.controllerDeadzone);
      const ly = applyDeadzone(gp.axes[1] ?? 0, this.controllerDeadzone);
      if (lx !== 0 || ly !== 0) {
        strafe = lx;
        fb = -ly;
        usingStick = true;
      }

      const active = activeModifier(gp);
      for (const actionId of Object.keys(this.controllerBindings) as ActionId[]) {
        const combo = this.controllerBindings[actionId];
        if (combo.modifier !== active) continue;
        const idx = physicalIndex(combo.button, gp);
        const pressed = gp.buttons[idx]?.pressed ?? false;
        if (pressed && !(this.prevButtons[idx] ?? false)) this.triggerAction(actionId);
      }
      for (let i = 0; i < gp.buttons.length; i++) this.prevButtons[i] = gp.buttons[i].pressed;
      if (this.prevButtons.length > gp.buttons.length) this.prevButtons.length = gp.buttons.length;
    }

    let move = { x: 0, z: 0 };
    let facing: number | undefined;
    this.keyboardCameraPan = 0;

    if (this.controlScheme === "legacy" && !usingStick) {
      const lateral = Math.max(-1, Math.min(1, strafe + pan));
      if (lateral !== 0 || fb !== 0) {
        move = relMove(lateral, fb, cameraYaw);
        const heading = Math.atan2(move.x, move.z);
        if (pan !== 0 || strafe === 0) {
          facing = heading;
        } else if (fb === 0) {
          facing = cameraYaw;
        } else if (fb > 0) {
          facing = heading;
        } else {
          facing = Math.atan2(-move.x, -move.z);
        }
      }
    } else if (usingStick) {
      if (strafe !== 0 || fb !== 0) {
        move = relMove(strafe, fb, cameraYaw);
        facing = Math.atan2(move.x, move.z);
      }
    } else {
      if (!this.standardFacingSynced) { this.standardFacing = cameraYaw; this.standardFacingSynced = true; }
      if (mouse.right) {
        this.standardFacing = cameraYaw;
      } else if (pan !== 0) {
        this.standardFacing = normalizeAngle(this.standardFacing + pan * STANDARD_TURN_RATE * dt);
      }
      facing = this.standardFacing;
      const moving = strafe !== 0 || fb !== 0;
      if (moving) move = relMove(strafe, fb, this.standardFacing);
      if (!mouse.left && !mouse.right && (moving || pan !== 0)) {
        this.keyboardCameraPan = shortestAngleDelta(cameraYaw, this.standardFacing) * Math.min(1, dt * CAMERA_FOLLOW_RATE);
      }
    }

    return { move, facing, jump, sprint, antiKnockback, provoke, cycleTarget, toggleInvincibility, toggleCooldowns };
  }

  private getGamepad(): Gamepad | null {
    const pads = this.cachedPads ?? this.readGamepads();
    if (this.selectedGamepadIndex !== null && pads[this.selectedGamepadIndex]) {
      return pads[this.selectedGamepadIndex];
    }
    for (const gp of pads) {
      if (gp) return gp;
    }
    return null;
  }
}
