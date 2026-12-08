import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PHASES } from "../conversation/phases.js";
import { ME } from "../memory/chatStore.js";
import { readLessons } from "../memory/lessons.js";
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

# Was wir gelernt haben

${readLessons() || "(noch nichts)"}

---

# Nachrichten ohne Text

„[Sprachnachricht]“, „[Bild]“, „[Video]“ und „[hat dir einen Snap geschickt]“ stehen für Inhalte ohne Text.
Bei NEUEN Nachrichten steht unter „Inhalte der neuen Nachrichten“, was darin ist: Bilder hängen an (bei Videos
3 Standbilder), Gesprochenes steht als Abschrift dabei. Geh darauf ein wie ein Mensch, der es gerade gesehen oder
gehört hat – konkret, ohne es nachzuerzählen, und nie „auf dem Bild sehe ich“. Bei älteren oder nicht lesbaren
Inhalten erfinde nie, was darin war: reagier ehrlich, ohne auf den Inhalt einzugehen, oder frag kurz nach.
Steht eine Abschrift dabei, HAST du die Sprachnachricht gehört – sag nie, du könntest sie gerade nicht anhören.

---

# Ausgabe

Antworte ausschließlich mit dem JSON-Objekt laut Schema:
- lage: 1–2 Sätze, wie du die Situation liest (Stimmung, was die Person will, was ein Mensch jetzt täte)
- action: "reply" (antworten), "wait" (nichts schicken) oder "handoff" (die echte Person soll übernehmen)
- messages: die Nachrichten, die nacheinander geschickt werden (meist 1, selten 2–3). Bei wait/handoff leer;
  bei handoff darfst du einen Vorschlag reinschreiben, er wird NICHT gesendet.
- phase: Phase nach dieser Antwort (1–7)
- proposed_meetup: true, wenn deine Nachricht ein Treffen vorschlägt
- meetup_response: Reaktion des Gegenübers auf einen früheren Treffen-Vorschlag: none | yes | maybe | no
- meetup: NUR wenn in dieser Nachricht Tag UND Uhrzeit fest vereinbart werden: „Tag Uhrzeit Ort“. Sonst leerer String.
- notes: die komplett überarbeiteten Notizen (### Person / ### Was ich erzählt habe / ### Offene Fäden), wenn sich etwas geändert hat; sonst ""
- lernen: eine allgemeine Lehre für alle Chats, nur bei klarem Beleg im Verlauf, sonst ""
- handoff_reason: Grund bei handoff, sonst ""`;
}

export const decisionSchema = {
  type: "object",
  additionalProperties: false,
  required: ["lage", "action", "messages", "phase", "proposed_meetup", "meetup_response", "meetup", "notes", "lernen", "handoff_reason"],
  properties: {
    lage: { type: "string" },
    action: { type: "string", enum: ["reply", "wait", "handoff"] },
    messages: { type: "array", items: { type: "string" } },
    phase: { type: "integer", minimum: 1, maximum: 7 },
    proposed_meetup: { type: "boolean" },
    meetup_response: { type: "string", enum: ["none", "yes", "maybe", "no"] },
    meetup: { type: "string" },
    notes: { type: "string" },
    lernen: { type: "string" },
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

${mediaSection(ctx)}${followUpSection(ctx)}${ctx.correction ? `\n## Korrektur\nDein letzter Vorschlag war ungültig: ${ctx.correction}\n` : ""}
Was schickst du jetzt?`;
}

/** Bilder aller neuen Nachrichten, in der Reihenfolge, in der mediaSection sie nummeriert. */
export const incomingImages = (ctx: ReplyContext) => ctx.incoming.flatMap((m) => m.media?.result?.images ?? []);

/** Was in den neuen Medien steckt: Abschriften und welche Bilder dazugehören. */
function mediaSection(ctx: ReplyContext): string {
  let n = 0;
  const lines = ctx.incoming
    .filter((m) => m.media)
    .map((m) => {
      const r = m.media!.result;
      if (!r) return `- ${m.text}: Inhalt nicht lesbar`;
      const imgs = r.images.map(() => ++n);
      const parts = [
        imgs.length ? `Bild ${imgs.join(", ")} (angehängt${m.media!.kind === "video" ? ", Standbilder aus dem Video" : ""})` : "",
        r.transcript ? `gesprochen: „${r.transcript}“` : m.media!.kind === "audio" ? "nicht verständlich" : "",
      ].filter(Boolean);
      return `- ${m.text}: ${parts.join(" · ") || "kein erkennbarer Inhalt"}`;
    });
  return lines.length ? `## Inhalte der neuen Nachrichten\n${lines.join("\n")}\n\n` : "";
}

/** Funkstille: einmal locker nachhaken – oder bewusst nicht. */
function followUpSection(ctx: ReplyContext): string {
  if (!ctx.followUpHours) return "";
  const h = Math.round(ctx.followUpHours);
  return `## Nachhaken
Seit ${h >= 36 ? `${Math.round(h / 24)} Tagen` : `${h} Stunden`} keine Antwort auf deine letzte Nachricht. Du darfst EINMAL nachhaken, wenn es
natürlich wirkt: ein neuer Anlass statt Wiederholung (etwas, das dir passiert ist, ein offener Faden aus den
Notizen, ein Bezug auf ihren Tag). Nie „??“, „hallo?“, „lebst du noch“ oder ein Vorwurf. War das Gespräch eh
natürlich zu Ende oder wirkte die Person zuletzt kühl: lieber "wait".

`;
}
