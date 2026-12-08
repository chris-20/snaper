import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { fmtDate } from "./chatStore.js";

/** Übergeordnete Notiz: was in Chats funktioniert und was nicht. Gilt für alle Chats. */
export const LESSONS_FILE = "lernen.md";

const HEADER = "# Was wir gelernt haben\n\nWas in Chats funktioniert und was nicht. Claude ergänzt, du darfst frei kürzen und umschreiben.\n\n";

/** shortcut: nur die letzten `max` Einträge gehen in den Prompt; wird die Datei lang, im Cockpit zusammenfassen. */
export function readLessons(file = LESSONS_FILE, max = 60): string {
  if (!existsSync(file)) return "";
  return readFileSync(file, "utf8").split("\n").filter((l) => l.startsWith("- ")).slice(-max).join("\n");
}

/** Hängt eine Lehre an, wenn sie nicht schon (gleichlautend) drinsteht. */
export function addLesson(file: string, chat: string, lesson: string, now = new Date()): boolean {
  const text = lesson.replace(/\s+/g, " ").trim();
  if (!text) return false;
  const current = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (current.toLowerCase().includes(text.toLowerCase())) return false;
  if (!current) writeFileSync(file, HEADER);
  appendFileSync(file, `- ${fmtDate(now)} (${chat}): ${text}\n`);
  return true;
}
