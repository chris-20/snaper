import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Eine Markdown-Datei pro Chat: chats/<name>.md
 *
 *   # Max
 *
 *   ## Notizen
 *   Freitext: wer ist das, Tonfall, Insider, worüber man redet …
 *
 *   ## Verlauf
 *   - 2026-12-06 18:30 · Max: hey was geht
 *   - 2026-12-06 18:31 · Ich: nix, bei dir?
 *
 * „Notizen“ pflegst du von Hand (später Kontext für Antworten),
 * „Verlauf“ wird automatisch angehängt.
 */
export interface ChatMessage {
  /** Anzeigename des Absenders, eigene Nachrichten als ME. */
  from: string;
  text: string;
  at?: Date;
}

export interface ChatFile {
  name: string;
  notes: string;
  history: ChatMessage[];
}

export const ME = "Ich";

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
const fmt = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Zeilenumbrüche in einer Nachricht als „⏎“, damit eine Zeile = eine Nachricht bleibt. */
const encode = (t: string) => t.replace(/\r?\n/g, " ⏎ ");
const decode = (t: string) => t.replace(/ ⏎ /g, "\n");

const LINE = /^- (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) · ([^:]+): (.*)$/;

export function parseChatFile(md: string, fallbackName: string): ChatFile {
  const name = md.match(/^# (.+)$/m)?.[1].trim() ?? fallbackName;
  const notes = md.match(/## Notizen\s*\n([\s\S]*?)(?=\n## |\s*$)/)?.[1].trim() ?? "";
  const verlauf = md.split(/^## Verlauf\s*$/m)[1] ?? "";
  const history: ChatMessage[] = [];
  for (const line of verlauf.split("\n")) {
    const m = line.match(LINE);
    if (m) history.push({ at: new Date(m[1].replace(" ", "T")), from: m[2].trim(), text: decode(m[3]) });
  }
  return { name, notes, history };
}

export class ChatStore {
  constructor(private dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  path(name: string): string {
    return join(this.dir, `${slugify(name)}.md`);
  }

  /** Lädt den Chat; legt die Datei an, falls es sie noch nicht gibt. */
  load(name: string): ChatFile {
    const p = this.path(name);
    if (!existsSync(p)) {
      writeFileSync(p, `# ${name}\n\n## Notizen\n\n\n## Verlauf\n`);
    }
    return parseChatFile(readFileSync(p, "utf8"), name);
  }

  append(name: string, messages: ChatMessage[]): void {
    if (!messages.length) return;
    this.load(name); // sorgt dafür, dass die Datei existiert
    const lines = messages.map((m) => `- ${fmt(m.at ?? new Date())} · ${m.from}: ${encode(m.text)}`);
    appendFileSync(this.path(name), lines.join("\n") + "\n");
  }
}

/**
 * Welche sichtbaren Nachrichten sind neu gegenüber dem gespeicherten Verlauf?
 *
 * Die Seite zeigt nur die letzten N Nachrichten. Wir suchen die längste
 * Überlappung „Ende des Verlaufs == Anfang des Sichtbaren“ und geben alles
 * danach zurück. Ohne Überlappung gilt alles Sichtbare als neu.
 */
export function newMessages(known: ChatMessage[], visible: ChatMessage[]): ChatMessage[] {
  const same = (a: ChatMessage, b: ChatMessage) => a.from === b.from && a.text === b.text;
  for (let k = Math.min(known.length, visible.length); k > 0; k--) {
    const tail = known.slice(known.length - k);
    if (tail.every((m, i) => same(m, visible[i]))) return visible.slice(k);
  }
  return visible;
}
