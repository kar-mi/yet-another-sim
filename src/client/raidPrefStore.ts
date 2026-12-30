export interface RaidPrefStore<T> {
  load(raidId: string): T | undefined;
  save(raidId: string, value: T): void;
  clear(raidId: string): void;
}

export function createRaidPrefStore<T>(storageKey: string, parse: (value: unknown) => T | undefined): RaidPrefStore<T> {
  const readAll = (): Record<string, T> => {
    try {
      const raw = localStorage.getItem(storageKey);
      const stored: unknown = raw ? JSON.parse(raw) : {};
      if (!stored || typeof stored !== "object" || Array.isArray(stored)) return {};
      const out: Record<string, T> = {};
      for (const [raidId, value] of Object.entries(stored)) {
        const parsed = parse(value);
        if (parsed !== undefined) out[raidId] = parsed;
      }
      return out;
    } catch {
      return {};
    }
  };

  const writeAll = (all: Record<string, T>): void => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(all));
    } catch {
    }
  };

  return {
    load: raidId => readAll()[raidId],
    save(raidId, value) {
      writeAll({ ...readAll(), [raidId]: value });
    },
    clear(raidId) {
      const all = readAll();
      delete all[raidId];
      writeAll(all);
    },
  };
}
