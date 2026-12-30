import { PARTICIPANT_ID_REGEX } from "@model/protocol";

const PARTICIPANT_KEY = "yas_participant_id";

export class ParticipantIdentity {
  private cached: string | null = null;

  get id(): string {
    if (this.cached) return this.cached;
    this.cached = this.read() ?? crypto.randomUUID();
    this.write(this.cached);
    return this.cached;
  }

  private read(): string | null {
    try {
      const raw = sessionStorage.getItem(PARTICIPANT_KEY);
      return raw !== null && PARTICIPANT_ID_REGEX.test(raw) ? raw : null;
    } catch {
      return null;
    }
  }

  private write(id: string): void {
    try {
      sessionStorage.setItem(PARTICIPANT_KEY, id);
    } catch {
    }
  }
}

export const participantIdentity = new ParticipantIdentity();
