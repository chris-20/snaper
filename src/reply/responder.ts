import { createInterface } from "node:readline/promises";
import type { Decision } from "../conversation/phases.js";
import type { ChatFile, ChatMessage } from "../memory/chatStore.js";

export interface ReplyContext {
  chat: ChatFile; // Notizen, Status, Verlauf (inkl. der neuen Nachrichten)
  incoming: ChatMessage[]; // was gerade neu reingekommen ist
  maxPhase: number; // höchste erlaubte Phase (harte Regel)
  now: Date;
  /** Gesetzt, wenn das Gegenüber so viele Stunden nicht geantwortet hat und einmal nachgehakt werden darf. */
  followUpHours?: number;
  /** Hinweis, falls ein vorheriger Versuch gegen eine Regel verstoßen hat. */
  correction?: string;
}

/** Entscheidet, WAS passiert: antworten, warten oder an dich übergeben. */
export interface Responder {
  decide(ctx: ReplyContext): Promise<Decision>;
}

/** Du tippst die Antwort selbst im Terminal. */
export class ManualResponder implements Responder {
  async decide({ chat, incoming }: ReplyContext): Promise<Decision> {
    console.log(`\n💬 ${chat.name} (Phase ${chat.status.phase}):`);
    for (const m of incoming) console.log(`   ${m.from}: ${m.text}`);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question("↪ Antwort (leer = nicht antworten, \\n = neue Nachricht): ");
    rl.close();
    const messages = answer.split("\\n").map((s) => s.trim()).filter(Boolean);
    return {
      action: messages.length ? "reply" : "wait",
      messages,
      phase: chat.status.phase,
      proposedMeetup: false,
      meetupResponse: "none",
    };
  }
}
