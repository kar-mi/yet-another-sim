import { describe, expect, test } from "bun:test";
import { TtlCache } from "./ttlCache";

describe("TtlCache", () => {
  test("coalesces concurrent loads", async () => {
    let resolveLoad!: (value: string[]) => void;
    let calls = 0;
    const load = () => {
      calls++;
      return new Promise<string[]>(resolve => { resolveLoad = resolve; });
    };
    const cache = new TtlCache(load, 60_000);

    const first = cache.get();
    const second = cache.get();
    expect(calls).toBe(1);
    resolveLoad(["raid"]);
    expect(await first).toEqual(["raid"]);
    expect(await second).toEqual(["raid"]);
  });

  test("reuses data within the TTL and reloads once after expiry", async () => {
    let now = 1_000;
    let calls = 0;
    const load = async () => ({ generation: ++calls });
    const cache = new TtlCache(load, 100, () => now);

    const first = await cache.get();
    now = 1_099;
    expect(await cache.get()).toBe(first);
    expect(calls).toBe(1);

    now = 1_100;
    const [second, coalesced] = await Promise.all([cache.get(), cache.get()]);
    expect(second).toBe(coalesced);
    expect(second.generation).toBe(2);
    expect(calls).toBe(2);
  });

  test("does not cache failed loads", async () => {
    let calls = 0;
    const cache = new TtlCache(async () => {
      if (++calls === 1) throw new Error("scan failed");
      return "ok";
    }, 100);

    await expect(cache.get()).rejects.toThrow("scan failed");
    expect(await cache.get()).toBe("ok");
    expect(calls).toBe(2);
  });
});
