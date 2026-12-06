import { createInterface } from "node:readline/promises";
import type { ChatFile, ChatMessage } from "../memory/chatStore.js";

export interface ReplyContext {
  chat: ChatFile; // Notizen + gespeicherter Verlauf aus der .md-Datei
  incoming: ChatMessage[]; // was gerade neu reingekommen ist
}

/**
 * Entscheidet, WAS geantwortet wird. Austauschbar:
 * heute „du tippst es im Terminal“, später z. B. ein KI-Modell mit den Notizen.
 * `null` = nicht antworten. Leerzeilen trennen mehrere Nachrichten.
 */
export interface Responder {
  reply(ctx: ReplyContext): Promise<string | null>;
}

/** Fragt im Terminal nach der Antwort. Leer lassen = nicht antworten. */
export class ManualResponder implements Responder {
  async reply({ chat, incoming }: ReplyContext): Promise<string | null> {
    console.log(`\n💬 ${chat.name}:`);
    for (const m of incoming) console.log(`   ${m.from}: ${m.text}`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question("↪ Antwort (leer = überspringen, \\n = neue Nachricht): ");
    rl.close();
    const text = answer.replace(/\\n/g, "\n\n").trim();
    return text || null;
  }
}
