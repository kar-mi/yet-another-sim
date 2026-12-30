import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "path";
import { LogFile, serverLogging } from "./logger";

const SESSION_LOG_DIR = join(import.meta.dir, "..", "..", "logs", "sessions");

afterEach(() => {
  const file = join(SESSION_LOG_DIR, "logger-batch-test.jsonl");
  if (existsSync(file)) rmSync(file);
  for (const name of ["logger-existing-pull-pull-1.jsonl", "logger-existing-pull-pull-2.jsonl"]) {
    const pullFile = join(SESSION_LOG_DIR, name);
    if (existsSync(pullFile)) rmSync(pullFile);
  }
});

test("session replay log batches adjacent frame writes", async () => {
  const log = serverLogging.createSessionLog("logger-batch-test");
  log.frame(0, [{ intents: {}, botsInvincible: false }]);
  log.frame(1, [{ intents: {}, botsInvincible: false }]);
  log.close();

  const lines = (await Bun.file(join(SESSION_LOG_DIR, "logger-batch-test.jsonl")).text()).trim().split("\n");
  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0])).toMatchObject({
    startTick: 0,
    frames: [
      { intents: {}, botsInvincible: false },
      { intents: {}, botsInvincible: false },
    ],
  });
});

test("session replay log does not overwrite an existing pull file", async () => {
  await Bun.write(join(SESSION_LOG_DIR, "logger-existing-pull-pull-1.jsonl"), "existing\n");

  const log = serverLogging.createSessionLog("logger-existing-pull-pull-1");
  log.frame(0, [{ intents: {}, botsInvincible: false }]);
  log.close();

  expect(await Bun.file(join(SESSION_LOG_DIR, "logger-existing-pull-pull-1.jsonl")).text()).toBe("existing\n");
  expect(await Bun.file(join(SESSION_LOG_DIR, "logger-existing-pull-pull-2.jsonl")).exists()).toBe(true);
});

test("a log file starts empty instead of overwriting the previous run's lines in place", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "yas-log-")), "sim.log");
  await Bun.write(path, "a much longer line left behind by the previous run\n".repeat(20));

  const log = new LogFile(path);
  log.write({ time: 0, level: "info", category: "session", msg: "started" });
  log.flush();

  const lines = (await Bun.file(path).text()).trim().split("\n");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain("started");
});
