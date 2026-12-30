import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "path";
import { consoleSink, formatRecord, logger, parseLevel, type LogRecord } from "@shared/logger";
import type { SessionLog } from "./sessionRaid";
import type { Frame } from "@model/protocol";
import type { World } from "@model/types";
import { REPLAY_FORMAT_VERSION } from "@model/replay";

const ROOT = join(import.meta.dir, "..", "..");
const LOG_DIR = join(ROOT, "logs");
const LOG_FILE = join(LOG_DIR, "sim.log");
const SESSION_LOG_DIR = join(LOG_DIR, "sessions");
const FILE_FLUSH_INTERVAL_MS = 1000;
const SESSION_FRAME_LOG_INTERVAL_MS = 250;

const environment = Bun.env.ENVIRONMENT || "production";
export const isDevelopment = environment === "development";

export function sanitizeSessionId(sessionId: string): string {
  return sessionId.replace(/[^a-zA-Z0-9_-]/g, "_");
}

function sessionLogPath(sessionId: string): string {
  let safeId = sanitizeSessionId(sessionId);
  const pullMatch = safeId.match(/^(.*-pull-)(\d+)$/);
  if (pullMatch) {
    let pull = Number(pullMatch[2]);
    while (existsSync(join(SESSION_LOG_DIR, `${safeId}.jsonl`))) {
      pull++;
      safeId = `${pullMatch[1]}${pull}`;
    }
  }
  return join(SESSION_LOG_DIR, `${safeId}.jsonl`);
}

class SessionLogWriter implements SessionLog {
  private readonly writer: Bun.FileSink;
  private readonly timer: ReturnType<typeof setInterval>;
  private dirty = false;
  private pendingStartTick: number | null = null;
  private pendingFrames: Frame[] = [];

  constructor(path: string, private readonly onClose: (log: SessionLogWriter) => void) {
    this.writer = Bun.file(path).writer();
    this.timer = setInterval(() => this.flush(), SESSION_FRAME_LOG_INTERVAL_MS);
    this.timer.unref();
  }

  header(raidId: string, world: World): void {
    this.writePendingFrames();
    this.writer.write(JSON.stringify({ header: true, formatVersion: REPLAY_FORMAT_VERSION, raidId, world }) + "\n");
    this.dirty = true;
  }

  frame(startTick: number, frames: Frame[]): void {
    if (this.pendingStartTick === null) this.pendingStartTick = startTick;
    this.pendingFrames.push(...frames);
  }

  close(): void {
    clearInterval(this.timer);
    this.flush();
    this.writer.end();
    this.onClose(this);
  }

  private writePendingFrames(): void {
    if (this.pendingStartTick === null || this.pendingFrames.length === 0) return;
    this.writer.write(JSON.stringify({ startTick: this.pendingStartTick, frames: this.pendingFrames }) + "\n");
    this.pendingStartTick = null;
    this.pendingFrames = [];
    this.dirty = true;
  }

  private flush(): void {
    this.writePendingFrames();
    if (!this.dirty) return;
    this.dirty = false;
    this.writer.flush();
  }
}

export class LogFile {
  private readonly writer: Bun.FileSink;
  private dirty = false;

  constructor(path: string) {
    writeFileSync(path, "");
    this.writer = Bun.file(path).writer();
    setInterval(() => this.flush(), FILE_FLUSH_INTERVAL_MS).unref();
  }

  write(record: LogRecord): void {
    this.writer.write(formatRecord(record) + "\n");
    this.dirty = true;
  }

  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    this.writer.flush();
  }
}

export class ServerLogging {
  private readonly sessionLogs = new Set<SessionLogWriter>();
  private logFile: LogFile | null = null;
  private shuttingDown = false;

  start(): void {
    if (this.logFile) return;
    mkdirSync(LOG_DIR, { recursive: true });
    const logFile = new LogFile(LOG_FILE);
    this.logFile = logFile;
    process.on("exit", () => logFile.flush());
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => this.shutdown());
    logger.configure({
      level: parseLevel(Bun.env.LOG_LEVEL, "warn"),
      sinks: [consoleSink, record => logFile.write(record)],
    });
  }

  createSessionLog(sessionId: string): SessionLog {
    mkdirSync(SESSION_LOG_DIR, { recursive: true });
    const log = new SessionLogWriter(sessionLogPath(sessionId), closed => this.sessionLogs.delete(closed));
    this.sessionLogs.add(log);
    return log;
  }

  private shutdown(): void {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.logFile?.flush();
    for (const log of [...this.sessionLogs]) log.close();
    process.exit(0);
  }
}

export const serverLogging = new ServerLogging();

export { logger };
