import type { ServerMessage } from "@model/protocol";

export type Send = (clientId: string, message: ServerMessage) => void;
export type Broadcast = (clientIds: string[], message: ServerMessage) => void;

export class SessionConnections {
  private readonly clientsByParticipant = new Map<string, string>();
  private readonly participantsByClient = new Map<string, string>();
  private readonly broadcastTo: Broadcast;

  constructor(private readonly send: Send, broadcast?: Broadcast) {
    this.broadcastTo = broadcast ?? ((clientIds, message) => { for (const clientId of clientIds) send(clientId, message); });
  }

  get size(): number {
    return this.clientsByParticipant.size;
  }

  has(participantId: string): boolean {
    return this.clientsByParticipant.has(participantId);
  }

  participantIds(): IterableIterator<string> {
    return this.clientsByParticipant.keys();
  }

  connect(clientId: string, participantId: string): { reconnecting: boolean } {
    const previousClientId = this.clientsByParticipant.get(participantId);
    if (previousClientId !== undefined) this.participantsByClient.delete(previousClientId);
    this.clientsByParticipant.set(participantId, clientId);
    this.participantsByClient.set(clientId, participantId);
    return { reconnecting: previousClientId !== undefined };
  }

  disconnect(clientId: string): string | null {
    const participantId = this.participantsByClient.get(clientId);
    if (participantId === undefined) return null;
    this.participantsByClient.delete(clientId);
    if (this.clientsByParticipant.get(participantId) !== clientId) return null;
    this.clientsByParticipant.delete(participantId);
    return participantId;
  }

  sendTo(participantId: string, message: ServerMessage): void {
    const clientId = this.clientsByParticipant.get(participantId);
    if (clientId !== undefined) this.send(clientId, message);
  }

  broadcast(message: ServerMessage, includes: (participantId: string) => boolean = () => true): void {
    const clientIds: string[] = [];
    for (const [participantId, clientId] of this.clientsByParticipant) {
      if (includes(participantId)) clientIds.push(clientId);
    }
    this.broadcastTo(clientIds, message);
  }
}
