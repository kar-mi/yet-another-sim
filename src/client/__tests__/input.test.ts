import { expect, test } from "bun:test";
import { InputController } from "../input";
import { DEFAULT_CONTROLLER_BINDINGS } from "../actions";
import type { KeyBindings } from "../settings";

const NO_MOUSE = { left: false, right: false };

function setup(pads: (Gamepad | null)[] = []) {
  const keys = new EventTarget();
  const input = new InputController(keys, () => pads);
  input.attach();
  const press = (type: "keydown" | "keyup", code: string, repeat = false) =>
    keys.dispatchEvent(Object.assign(new Event(type), { code, repeat }));
  return { input, down: (code: string, repeat?: boolean) => press("keydown", code, repeat), up: (code: string) => press("keyup", code) };
}

function pad(pressed: number[] = [], axes = [0, 0, 0, 0]): Gamepad {
  return {
    index: 0,
    id: "Xbox Controller",
    mapping: "standard",
    axes,
    buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: pressed.includes(i) ? 1 : 0 })),
  } as unknown as Gamepad;
}

test("held movement keys move until released", () => {
  const { input, down, up } = setup();
  down("KeyW");
  expect(input.getIntent(0, 0.016, NO_MOUSE).move).toEqual({ x: 0, z: 1 });
  up("KeyW");
  expect(input.getIntent(0, 0.016, NO_MOUSE).move).toEqual({ x: 0, z: 0 });
});

test("a one-shot key notifies the sink once and is consumed by the next intent", () => {
  const { input, down } = setup();
  let fired = 0;
  input.setOneShotSink(() => { fired++; });
  down("Digit1");
  down("Digit1", true);
  expect(fired).toBe(1);
  expect(input.getIntent(0, 0, NO_MOUSE).sprint).toBe(true);
  expect(input.getIntent(0, 0, NO_MOUSE).sprint).toBe(false);
});

test("HUD actions wait for the next frame while toggles notify the sink", () => {
  const { input } = setup();
  let fired = 0;
  input.setOneShotSink(() => { fired++; });
  input.triggerAction("jump");
  expect(fired).toBe(0);
  input.toggleInvincibility();
  input.toggleCooldowns();
  expect(fired).toBe(2);
  expect(input.getIntent(0, 0, NO_MOUSE)).toMatchObject({ jump: true, toggleInvincibility: true, toggleCooldowns: true });
});

test("suppressed input drops held keys and queued actions", () => {
  const { input, down } = setup();
  down("KeyW");
  down("Space");
  input.setGameplayInputSuppressed(true);
  expect(input.getIntent(0, 0, NO_MOUSE)).toEqual({ move: { x: 0, z: 0 } });
  input.setGameplayInputSuppressed(false);
  expect(input.getIntent(0, 0, NO_MOUSE)).toMatchObject({ move: { x: 0, z: 0 }, jump: false });
});

test("rebinding changes which key acts", () => {
  const { input, down } = setup();
  input.setKeyBindings({ jump: "KeyJ" } as KeyBindings);
  down("Space");
  expect(input.getIntent(0, 0, NO_MOUSE).jump).toBe(false);
  down("KeyJ");
  expect(input.getIntent(0, 0, NO_MOUSE).jump).toBe(true);
});

test("setting the control scheme re-syncs standard facing to the camera", () => {
  const { input } = setup();
  input.setControlScheme("standard");
  expect(input.getIntent(1, 0, NO_MOUSE).facing).toBe(1);
  expect(input.getIntent(2, 0, NO_MOUSE).facing).toBe(1);
  input.setControlScheme("standard");
  expect(input.getIntent(2, 0, NO_MOUSE).facing).toBe(2);
});

test("a controller button acts once per press, on the following intent", () => {
  const pads = [pad()];
  const { input } = setup(pads);
  input.setControllerBindings({ ...DEFAULT_CONTROLLER_BINDINGS, jump: { modifier: "none", button: "faceBottom" } });
  input.getIntent(0, 0, NO_MOUSE);
  pads[0] = pad([0]);
  expect(input.getIntent(0, 0, NO_MOUSE).jump).toBe(false);
  expect(input.getIntent(0, 0, NO_MOUSE).jump).toBe(true);
  expect(input.getIntent(0, 0, NO_MOUSE).jump).toBe(false);
});

test("detach stops listening and instances do not share state", () => {
  const first = setup();
  const second = setup();
  first.down("KeyW");
  expect(second.input.getIntent(0, 0, NO_MOUSE).move).toEqual({ x: 0, z: 0 });
  second.input.detach();
  second.down("KeyW");
  expect(second.input.getIntent(0, 0, NO_MOUSE).move).toEqual({ x: 0, z: 0 });
});
