import { SessionStreamEvent, SessionStreamInput } from '../../../../packages/protocol/src';
import { Store } from '../store';

export class SessionBuffer {
  public readonly sessionId: string;
  private currentSeq: number;
  private ring: SessionStreamEvent[] = [];
  private capacity: number;
  private store: Store;

  constructor(sessionId: string, store: Store, capacity: number = 2000) {
    this.sessionId = sessionId;
    this.store = store;
    this.capacity = capacity;
    // Continue the stored numbering, so events from before a restart stay replayable
    this.currentSeq = store.getLastSeq(sessionId);
  }

  public nextSeq(): number {
    this.currentSeq += 1;
    return this.currentSeq;
  }

  public append(eventWithoutSeq: SessionStreamInput): SessionStreamEvent {
    const seq = this.nextSeq();
    const event = { ...eventWithoutSeq, seq } as SessionStreamEvent;

    this.ring.push(event);
    if (this.ring.length > this.capacity) {
      this.ring.shift();
    }

    // Persist to SQLite
    try {
      this.store.appendEvent({
        sessionId: this.sessionId,
        seq: event.seq,
        type: event.type,
        payload: JSON.stringify(event),
        createdAt: Date.now(),
      });
    } catch (err) {
      console.error(`Failed to store event for session ${this.sessionId}:`, err);
    }

    return event;
  }

  public getSince(lastSeq: number = 0): SessionStreamEvent[] {
    if (this.ring.length > 0 && this.ring[0].seq <= lastSeq + 1) {
      return this.ring.filter((e) => e.seq > lastSeq);
    }

    const stored = this.store.getEventsAfter(this.sessionId, lastSeq, this.capacity);
    return stored.map((s) => JSON.parse(s.payload) as SessionStreamEvent);
  }

  public getLatest(): SessionStreamEvent | undefined {
    return this.ring[this.ring.length - 1];
  }
}
