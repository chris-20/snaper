import type { MediaBlob, MediaResult } from "../media/media.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Eine Markdown-Datei pro Chat: chats/<name>.md
 *
 *   # Max
 *
 *   ## Notizen            ← pflegst du (und der Bot ergänzt Fakten)
 *   - Ton: locker …
 *
 *   ## Status             ← pflegt der Bot (Phase, Treffen, Pause)
 *   - Phase: 2
 *   …
 *
 *   ## Verlauf            ← wird automatisch angehängt
 *   - 2026-12-06 18:30 · Max: hey was geht
 */
export interface ChatMessage {
  from: string;
  text: string;
  at?: Date;
  /** Nur im Arbeitsspeicher, nie in der .md: Inhalt einer Nachricht ohne Text (Bild, Video, Sprache, Snap). */
  media?: {
    kind: MediaBlob["kind"];
    /** Adresse, unter der die Seite das Medium geladen hat (blob:/https:). */
    src?: string;
    blob?: MediaBlob;
    result?: MediaResult;
  };
}

export interface ChatStatus {
  phase: number;
  firstContact?: string; // YYYY-MM-DD
  meetAsks: number; // wie oft ein Treffen vorgeschlagen wurde
  declines: number; // wie oft abgelehnt
  lastDecline?: string; // YYYY-MM-DD
  paused: boolean;
  pauseReason?: string;
  meetup?: string; // vereinbartes Treffen, Freitext
  followedUp?: string; // wann zuletzt nachgehakt wurde (YYYY-MM-DD HH:MM), einmal pro Funkstille
}

export interface ChatFile {
  name: string;
  notes: string;
  status: ChatStatus;
  history: ChatMessage[];
}

export const ME = "Ich";

/** Bot und Dashboard lesen dieselben Dateien: erst Kopie schreiben, dann umbenennen, sonst liest der andere eine halbe Datei. */
export function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, file);
}

export const defaultStatus = (): ChatStatus => ({ phase: 1, meetAsks: 0, declines: 0, paused: false });

export function slugify(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^\w\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-")
      .toLowerCase() || "unbenannt"
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
export const fmtDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fmt = (d: Date) => `${fmtDate(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

const encode = (t: string) => t.replace(/\r?\n/g, " ⏎ ");
const decode = (t: string) => t.replace(/ ⏎ /g, "\n");

const LINE = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · ([^:]+): (.*)$/;

/** Inhalt eines `## Abschnitts` (ohne Überschrift), oder undefined. */
function section(md: string, title: string): string | undefined {
  const re = new RegExp(`^## ${title}[ \\t]*\\n([\\s\\S]*?)(?=^## |(?![\\s\\S]))`, "m");
  return md.match(re)?.[1];
}

const STATUS_KEYS: Record<string, keyof ChatStatus> = {
  Phase: "phase",
  "Erster Kontakt": "firstContact",
  "Treffen vorgeschlagen": "meetAsks",
  Absagen: "declines",
  "Letzte Absage": "lastDecline",
  Pausiert: "paused",
  Pausegrund: "pauseReason",
  Treffen: "meetup",
  Nachgehakt: "followedUp",
};

export function parseStatus(text: string | undefined): ChatStatus {
  const s = defaultStatus() as unknown as Record<string, unknown>;
  for (const line of (text ?? "").split("\n")) {
    const m = line.match(/^- ([^:]+):\s*(.*)$/);
    const key = m && STATUS_KEYS[m[1].trim()];
    if (!key) continue;
    const v = m[2].trim();
    if (v === "" || v === "-") continue;
    if (key === "phase" || key === "meetAsks" || key === "declines") s[key] = parseInt(v, 10) || 0;
    else if (key === "paused") s[key] = /^(ja|yes|true)/i.test(v);
    else s[key] = v;
  }
  return s as unknown as ChatStatus;
}

export function renderStatus(st: ChatStatus): string {
  const v = (x: unknown) => (x === undefined || x === "" ? "-" : String(x));
  return [
    `- Phase: ${st.phase}`,
    `- Erster Kontakt: ${v(st.firstContact)}`,
    `- Treffen vorgeschlagen: ${st.meetAsks}`,
    `- Absagen: ${st.declines}`,
    `- Letzte Absage: ${v(st.lastDecline)}`,
    `- Pausiert: ${st.paused ? "ja" : "nein"}`,
    `- Pausegrund: ${v(st.pauseReason)}`,
    `- Treffen: ${v(st.meetup)}`,
    `- Nachgehakt: ${v(st.followedUp)}`,
  ].join("\n");
}

export function parseChatFile(md: string, fallbackName: string): ChatFile {
  const name = md.match(/^# (.+)$/m)?.[1].trim() ?? fallbackName;
  const notes = (section(md, "Notizen") ?? "").trim();
  const status = parseStatus(section(md, "Status"));
  const history: ChatMessage[] = [];
  for (const line of (section(md, "Verlauf") ?? "").split("\n")) {
    const m = line.match(LINE);
    if (m) history.push({ at: new Date(m[1].replace(" ", "T")), from: m[2].trim(), text: decode(m[3]) });
  }
  return { name, notes, status, history };
}

export function renderChatFile(c: ChatFile): string {
  const lines = c.history.map((m) => `- ${fmt(m.at ?? new Date())} · ${m.from}: ${encode(m.text)}`);
  return (
    `# ${c.name}\n\n## Notizen\n${c.notes ? c.notes + "\n" : ""}\n` +
    `## Status\n${renderStatus(c.status)}\n\n` +
    `## Verlauf\n${lines.join("\n")}${lines.length ? "\n" : ""}`
  );
}

export class ChatStore {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  path(name: string): string {
    return join(this.dir, `${slugify(name)}.md`);
  }

  load(name: string): ChatFile {
    const p = this.path(name);
    if (!existsSync(p)) {
      const fresh: ChatFile = { name, notes: "", status: { ...defaultStatus(), firstContact: fmtDate(new Date()) }, history: [] };
      writeAtomic(p, renderChatFile(fresh));
      return fresh;
    }
    return parseChatFile(readFileSync(p, "utf8"), name);
  }

  save(c: ChatFile): void {
    writeAtomic(this.path(c.name), renderChatFile(c));
  }

  append(name: string, messages: ChatMessage[]): void {
    if (!messages.length) return;
    const c = this.load(name);
    c.history.push(...messages.map((m) => ({ ...m, at: m.at ?? new Date() })));
    this.save(c);
  }

  updateStatus(name: string, patch: Partial<ChatStatus>): ChatStatus {
    const c = this.load(name);
    c.status = { ...c.status, ...patch };
    this.save(c);
    return c.status;
  }

  /** Ersetzt die Notizen. `#`/`##`-Überschriften werden zu `###`, sonst zerbrechen sie die Abschnitte der Datei. */
  setNotes(name: string, notes: string): void {
    const c = this.load(name);
    c.notes = notes.replace(/^#{1,2}(?=\s)/gm, "###").trim();
    this.save(c);
  }
}

export const SNAP_MARKER = "[hat dir einen Snap geschickt]";
/** Ereignisse, die im Verlauf stehen, aber nicht als Text auf der Seite („[Sprachnachricht]“ dagegen schon). */
export const isMarker = (m: ChatMessage) => m.text === SNAP_MARKER;

/**
 * Welche sichtbaren Nachrichten sind neu gegenüber dem gespeicherten Verlauf?
 * Längste Überlappung „Ende des Verlaufs == Anfang des Sichtbaren“, Rest ist neu.
 */
export function newMessages(knownAll: ChatMessage[], visible: ChatMessage[]): ChatMessage[] {
  // Platzhalter („[Sprachnachricht]“, „[Bild]“, Snap-Marker) zählen beim Abgleich nicht: ältere Verläufe kennen sie
  // nicht, sonst passt nichts zusammen und der ganze Chat gälte als neu. Abgeglichen wird nur Text.
  const isText = (m: ChatMessage) => !/^\[[^\]]+\]$/.test(m.text);
  const known = knownAll.filter(isText);
  const vis = visible.map((m, i) => ({ m, i })).filter(({ m }) => isText(m));
  const same = (a: ChatMessage, b: ChatMessage) => a.from === b.from && a.text === b.text;
  for (let k = Math.min(known.length, vis.length); k > 0; k--) {
    const tail = known.slice(known.length - k);
    if (tail.every((m, j) => same(m, vis[j].m))) return visible.slice(vis[k - 1].i + 1);
  }
  // Kein Text zum Abgleichen (z. B. nur Sprachnachrichten): mit Platzhaltern vergleichen.
  const all = knownAll.filter((m) => !isMarker(m));
  for (let k = Math.min(all.length, visible.length); k > 0; k--) {
    if (all.slice(all.length - k).every((m, j) => same(m, visible[j]))) return visible.slice(k);
  }
  return visible;
}
