import { existsSync, mkdirSync, readFileSync, watch } from "node:fs";
import { dirname, join } from "node:path";
import { writeAtomic } from "../memory/chatStore.js";

/** Lebenszeichen des Bots: was er gerade macht und wann er sich spätestens wieder meldet. */
export interface Heartbeat {
  at: string;
  doing: string;
  nextAt: string;
}

/** Laufzeit-Zustand, der Neustarts überlebt: state/state.json */
interface Persisted {
  queue: Record<string, { dueAt: string; noticedAt: string; why: string }>;
  lastOut: Record<string, string>;
  /** Chat-Schlüssel → Snapchat-Chat-ID. Schlüssel = Anzeigename, bei Doppelten „Name (2)“ … */
  ids?: Record<string, string>;
  bot?: Heartbeat;
}

/**
 * Liest die Datei bei jedem Zugriff neu: Bot und Dashboard sind zwei Prozesse
 * und ändern beide die Warteschlange. Mit einer Kopie im Speicher würde der eine
 * die Änderungen des anderen überschreiben.
 */
export class StateStore {
  constructor(private file: string) {}

  /** Bot-Log liegt neben state.json. */
  get logFile() {
    mkdirSync(dirname(this.file), { recursive: true });
    return join(dirname(this.file), "bot.log");
  }

  private get data(): Persisted {
    const base: Persisted = { queue: {}, lastOut: {} };
    return existsSync(this.file) ? { ...base, ...JSON.parse(readFileSync(this.file, "utf8")) } : base;
  }

  private update(fn: (d: Persisted) => void) {
    const d = this.data;
    fn(d);
    mkdirSync(dirname(this.file), { recursive: true });
    writeAtomic(this.file, JSON.stringify(d, null, 2));
  }

  isQueued(chat: string) {
    return chat in this.data.queue;
  }

  enqueue(chat: string, dueAt: Date, noticedAt: Date, why: string) {
    this.update((d) => (d.queue[chat] = { dueAt: dueAt.toISOString(), noticedAt: noticedAt.toISOString(), why }));
  }

  dequeue(chat: string) {
    this.update((d) => delete d.queue[chat]);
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
    this.update((d) => (d.lastOut[chat] = at.toISOString()));
  }

  /**
   * Fester Schlüssel für einen Chat (Dateiname, Warteschlange): beim ersten Sehen der
   * Anzeigename, ist der schon an eine andere ID vergeben „Name (2)“, „Name (3)“ …
   * Bleibt danach gleich, auch wenn später ein gleichnamiger Kontakt dazukommt.
   */
  chatKey(id: string | undefined, name: string): string {
    if (!id) return name;
    const ids = this.data.ids ?? {};
    const known = Object.keys(ids).find((k) => ids[k] === id);
    if (known) return known;
    let key = name;
    for (let n = 2; key in ids; n++) key = `${name} (${n})`;
    this.update((d) => (d.ids = { ...d.ids, [key]: id }));
    return key;
  }

  /** Alle Chats, mit denen wir schon zu tun hatten. */
  knownChats(): string[] {
    return Object.keys(this.data.ids ?? {});
  }

  /** Schlüssel eines schon bekannten Chats, ohne einen neuen zu vergeben. */
  knownKey(id: string | undefined): string | undefined {
    const ids = this.data.ids ?? {};
    return id ? Object.keys(ids).find((k) => ids[k] === id) : undefined;
  }

  chatId(key: string): string | undefined {
    return this.data.ids?.[key];
  }

  beat(doing: string, nextInMs: number) {
    const now = Date.now();
    this.update((d) => (d.bot = { at: new Date(now).toISOString(), doing, nextAt: new Date(now + nextInMs).toISOString() }));
  }

  /** Wartet, bis jemand anderes (Dashboard) die Datei ändert, oder bis `ms` um ist. true = geändert. */
  changed(ms: number): Promise<boolean> {
    if (!existsSync(this.file)) return new Promise((r) => setTimeout(() => r(false), ms));
    return new Promise((done) => {
      const w = watch(this.file, () => finish(true)).on("error", () => finish(true)); // ohne Listener beendet ein Watch-Fehler den Prozess
      const timer = setTimeout(() => finish(false), ms);
      const finish = (v: boolean) => (w.close(), clearTimeout(timer), done(v));
    });
  }

  heartbeat(): Heartbeat | undefined {
    return this.data.bot;
  }
}
