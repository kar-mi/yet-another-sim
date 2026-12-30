import { ConnectionCounter } from "./rateLimit";

export interface CapacitySnapshot {
  sessions: number;
  maxSessions: number;
  availableSessions: number;
}

export function capacitySnapshot(sessions: number, maxSessions: number): CapacitySnapshot {
  return { sessions, maxSessions, availableSessions: Math.max(0, maxSessions - sessions) };
}

export class ServerCapacity {
  private readonly connectionsByIp: ConnectionCounter;
  private rooms = 0;
  private clients = 0;

  constructor(readonly maxRooms: number, maxConnectionsPerIp: number) {
    this.connectionsByIp = new ConnectionCounter(maxConnectionsPerIp);
  }

  get activeRooms(): number {
    return this.rooms;
  }

  get connectedClients(): number {
    return this.clients;
  }

  tryReserveRoom(): boolean {
    if (this.rooms >= this.maxRooms) return false;
    this.rooms++;
    return true;
  }

  releaseRoom(): void {
    this.rooms = Math.max(0, this.rooms - 1);
  }

  tryConnect(ip: string): boolean {
    if (!this.connectionsByIp.tryAcquire(ip)) return false;
    this.clients++;
    return true;
  }

  disconnect(ip: string): void {
    this.clients = Math.max(0, this.clients - 1);
    this.connectionsByIp.release(ip);
  }
}
