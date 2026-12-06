import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Laufzeit-Zustand, der Neustarts überlebt: state/state.json */
interface Persisted {
  queue: Record<string, { dueAt: string; noticedAt: string; why: string }>;
  lastOut: Record<string, string>;
}

export class StateStore {
  private data: Persisted = { queue: {}, lastOut: {} };

  constructor(private file: string) {
    if (existsSync(file)) this.data = { ...this.data, ...JSON.parse(readFileSync(file, "utf8")) };
  }

  private save() {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(this.data, null, 2));
  }

  isQueued(chat: string) {
    return chat in this.data.queue;
  }

  enqueue(chat: string, dueAt: Date, noticedAt: Date, why: string) {
    this.data.queue[chat] = { dueAt: dueAt.toISOString(), noticedAt: noticedAt.toISOString(), why };
    this.save();
  }

  dequeue(chat: string) {
    delete this.data.queue[chat];
    this.save();
  }

  /** Chats, deren Antwortzeit erreicht ist, älteste zuerst. */
  due(now = new Date()): string[] {
    return Object.entries(this.data.queue)
      .filter(([, q]) => new Date(q.dueAt) <= now)
      .sort(([, a], [, b]) => a.dueAt.localeCompare(b.dueAt))
      .map(([c]) => c);
  }

  queued() {
    return Object.entries(this.data.queue).map(([chat, q]) => ({ chat, ...q }));
  }

  lastOut(chat: string): Date | undefined {
    const v = this.data.lastOut[chat];
    return v ? new Date(v) : undefined;
  }

  markSent(chat: string, at = new Date()) {
    this.data.lastOut[chat] = at.toISOString();
    this.save();
  }
}
