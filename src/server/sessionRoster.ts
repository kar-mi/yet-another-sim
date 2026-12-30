function playerOwnedBy(owners: ReadonlyMap<string, string | null>, participantId: string): string | null {
  for (const [playerId, ownerId] of owners) {
    if (ownerId === participantId) return playerId;
  }
  return null;
}

export class SessionRoster {
  readonly slots = new Map<string, string | null>();
  readonly observers = new Set<string>();
  readonly pullSlots = new Map<string, string>();
  readonly pullObservers = new Set<string>();

  addSlots(playerIds: Iterable<string>): void {
    for (const playerId of playerIds) this.slots.set(playerId, null);
  }

  hasClaimedSlot(): boolean {
    return [...this.slots.values()].some(ownerId => ownerId !== null);
  }

  playerFor(participantId: string): string | null {
    return playerOwnedBy(this.slots, participantId);
  }

  pullPlayerFor(participantId: string): string | null {
    return playerOwnedBy(this.pullSlots, participantId);
  }

  isHumanInPull(playerId: string): boolean {
    return this.pullSlots.has(playerId);
  }

  inPull(participantId: string): boolean {
    return this.pullObservers.has(participantId) || this.pullPlayerFor(participantId) !== null;
  }

  pullParticipants(): string[] {
    return [...this.pullSlots.values(), ...this.pullObservers];
  }

  freezeForPull(): void {
    this.pullSlots.clear();
    for (const [playerId, ownerId] of this.slots) {
      if (ownerId) this.pullSlots.set(playerId, ownerId);
    }
    this.pullObservers.clear();
    for (const observerId of this.observers) this.pullObservers.add(observerId);
  }

  leavePull(participantId: string): boolean {
    const wasObserving = this.pullObservers.delete(participantId);
    const playerId = this.pullPlayerFor(participantId);
    if (playerId) this.pullSlots.delete(playerId);
    return wasObserving || playerId !== null;
  }

  releaseSeats(participantId: string): void {
    for (const [playerId, ownerId] of this.slots) {
      if (ownerId === participantId) this.slots.set(playerId, null);
    }
    this.observers.delete(participantId);
  }
}
