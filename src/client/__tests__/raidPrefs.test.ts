import { afterEach, beforeEach, expect, test } from "bun:test";
import { clearRngConstraints, loadRngConstraints, saveRngConstraints } from "../rngPrefs";
import { clearWaymarkPreset, loadWaymarkPreset, saveWaymarkPreset } from "../waymarkPrefs";

const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
let values: Map<string, string>;

function stubStorage(value: unknown): void {
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value });
}

beforeEach(() => {
  values = new Map();
  stubStorage({
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});

afterEach(() => {
  if (original) Object.defineProperty(globalThis, "localStorage", original);
  else Reflect.deleteProperty(globalThis, "localStorage");
});

test("raid prefs are saved and cleared per raid", () => {
  saveRngConstraints("a", { x: 1 });
  saveRngConstraints("b", { y: 2 });
  saveWaymarkPreset("a", "standard-12");
  clearRngConstraints("a");
  expect(loadRngConstraints("a")).toEqual({});
  expect(loadRngConstraints("b")).toEqual({ y: 2 });
  expect(loadWaymarkPreset("a")).toBe("standard-12");
  clearWaymarkPreset("a");
  expect(loadWaymarkPreset("a")).toBeNull();
});

test("invalid stored prefs are dropped", () => {
  values.set("yas_rng_constraints", JSON.stringify({ a: { x: 1, y: -1, z: "2" }, b: [1], c: null }));
  values.set("yas_waymark_preset", JSON.stringify({ a: "standard-12", b: "unknown", c: 3 }));
  expect(loadRngConstraints("a")).toEqual({ x: 1 });
  expect(loadRngConstraints("b")).toEqual({});
  expect(loadRngConstraints("c")).toEqual({});
  expect(loadWaymarkPreset("a")).toBe("standard-12");
  expect(loadWaymarkPreset("b")).toBeNull();
  expect(loadWaymarkPreset("c")).toBeNull();
});

test("raid prefs tolerate corrupt or unavailable storage", () => {
  values.set("yas_rng_constraints", "{");
  expect(loadRngConstraints("a")).toEqual({});
  stubStorage(undefined);
  expect(() => saveRngConstraints("a", { x: 1 })).not.toThrow();
  expect(loadWaymarkPreset("a")).toBeNull();
});
