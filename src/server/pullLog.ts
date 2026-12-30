import type { World } from "@model/types";
import type { SessionLog } from "./sessionRaid";

export class PullLog {
  private pullNumber = 0;
  private log: SessionLog | null = null;

  constructor(
    private readonly sessionId: string,
    private readonly createSessionLog?: (sessionId: string) => SessionLog,
  ) {}

  get current(): SessionLog | null {
    return this.log;
  }

  open(raidId: string, world: World): void {
    this.close();
    this.pullNumber++;
    this.log = this.createSessionLog?.(`${this.sessionId}-pull-${this.pullNumber}`) ?? null;
    this.log?.header(raidId, world);
  }

  close(): void {
    this.log?.close();
    this.log = null;
  }
}
