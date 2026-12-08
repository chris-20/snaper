import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PHASES } from "../conversation/phases.js";
import { ME } from "../memory/chatStore.js";
import type { ReplyContext } from "./responder.js";

const read = (p: string, fallback = "") => (existsSync(resolve(p)) ? readFileSync(resolve(p), "utf8") : fallback);

/** Systemprompt: Leitfaden + Persona + Ausgabeformat. Stabil → gut cachebar. */
export function systemPrompt(): string {
  const playbook = read("playbook/gespraech.md");
  const persona = read("persona.md", read("persona.beispiel.md"));
  return `${playbook}

---

${persona}

---

# Ausgabe

Antworte ausschließlich mit dem JSON-Objekt laut Schema:
- action: "reply" (antworten), "wait" (nichts schicken) oder "handoff" (die echte Person soll übernehmen)
- messages: die Nachrichten, die nacheinander geschickt werden (meist 1, selten 2–3). Bei wait/handoff leer;
  bei handoff darfst du einen Vorschlag reinschreiben, er wird NICHT gesendet.
- phase: Phase nach dieser Antwort (1–7)
- proposed_meetup: true, wenn deine Nachricht ein Treffen vorschlägt
- meetup_response: Reaktion des Gegenübers auf einen früheren Treffen-Vorschlag: none | yes | maybe | no
- meetup: NUR wenn in dieser Nachricht Tag UND Uhrzeit fest vereinbart werden: „Tag Uhrzeit Ort“. Sonst leerer String.
- notes_add: neue dauerhafte Fakten über die Person (kurze Stichpunkte), sonst []
- handoff_reason: Grund bei handoff, sonst ""`;
}

export const decisionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["action", "messages", "phase", "proposed_meetup", "meetup_response", "meetup", "notes_add", "handoff_reason"],
  properties: {
    action: { type: "string", enum: ["reply", "wait", "handoff"] },
    messages: { type: "array", items: { type: "string" } },
    phase: { type: "integer", minimum: 1, maximum: 7 },
    proposed_meetup: { type: "boolean" },
    meetup_response: { type: "string", enum: ["none", "yes", "maybe", "no"] },
    meetup: { type: "string" },
    notes_add: { type: "array", items: { type: "string" } },
    handoff_reason: { type: "string" },
  },
};

const WEEKDAYS = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const stamp = (d?: Date) => (d ? `${WEEKDAYS[d.getDay()]} ${d.toISOString().slice(5, 10)} ${hhmm(d)}` : "?");

/** Nutzerprompt: alles zu diesem einen Chat. */
export function userPrompt(ctx: ReplyContext, historyLimit = 60): string {
  const { chat, incoming, maxPhase, now } = ctx;
  const st = chat.status;
  const history = chat.history.slice(-historyLimit);
  const firstNew = history.length - incoming.length;
  const lines = history.map((m, i) => {
    const who = m.from === ME ? "Ich" : m.from;
    return `[${stamp(m.at)}] ${who}: ${m.text}${i >= firstNew ? "   ← neu" : ""}`;
  });

  const name = chat.name.replace(/ \(\d+\)$/, ""); // „Max (2)“ ist nur unser Schlüssel für den zweiten Max
  return `Chat mit: ${name}
Jetzt: ${stamp(now)}

## Notizen zu ${name}
${chat.notes || "(noch keine)"}

## Stand
- Aktuelle Phase: ${st.phase} (${PHASES[st.phase]})
- Höchste erlaubte Phase gerade: ${maxPhase} (${PHASES[maxPhase]})${maxPhase < 5 ? " → KEIN Treffen vorschlagen." : ""}
- Treffen schon vorgeschlagen: ${st.meetAsks}×, Absagen: ${st.declines}
- Vereinbartes Treffen: ${st.meetup ?? "keins"}

## Verlauf (älteste zuerst)
${lines.join("\n") || "(leer)"}

${ctx.correction ? `\n## Korrektur\nDein letzter Vorschlag war ungültig: ${ctx.correction}\n` : ""}
Was schickst du jetzt?`;
}
