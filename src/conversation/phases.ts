import { fmtDate, ME, type ChatFile, type ChatStatus } from "../memory/chatStore.js";
import type { Settings } from "../settings.js";

export const PHASES: Record<number, string> = {
  1: "Einstieg",
  2: "Kennenlernen",
  3: "Vertiefen",
  4: "Andeuten",
  5: "Vorschlagen",
  6: "Planen",
  7: "Vereinbart",
};

/** Was die KI zu einer Antwort zurückgibt (strukturiert). */
export interface Decision {
  /** Wie Claude die Situation liest – nur zum Nachvollziehen, wird nicht gesendet. */
  lage?: string;
  action: "reply" | "wait" | "handoff";
  messages: string[];
  /** Phase, in der das Gespräch nach dieser Antwort steht. */
  phase: number;
  /** Enthält die Antwort einen Treffen-Vorschlag? */
  proposedMeetup: boolean;
  /** Reaktion des Gegenübers auf einen früheren Vorschlag. */
  meetupResponse: "none" | "yes" | "maybe" | "no";
  /** Konkret vereinbarter Termin/Ort, falls gerade festgemacht. */
  meetup?: string;
  /** Komplett überarbeitete Notizen; undefined = unverändert. */
  notes?: string;
  /** Allgemeine Lehre für alle Chats (→ lernen.md). */
  lernen?: string;
  handoffReason?: string;
}

const days = (a: string, b: Date) => (b.getTime() - new Date(a + "T00:00").getTime()) / 86_400_000;

/**
 * Höchste Phase, die das Gespräch JETZT erreichen darf – unabhängig davon,
 * was die KI meint. Verhindert Treffen-Fragen zu früh oder nach Absagen.
 */
export function maxAllowedPhase(chat: ChatFile, settings: Settings, now = new Date()): number {
  const st = chat.status;
  if (st.meetup) return 7;
  if (st.declines >= settings.maxDeclines) return 3;
  if (st.lastDecline && days(st.lastDecline, now) < settings.cooldownDaysAfterDecline) return 3;

  const inbound = chat.history.filter((m) => m.from !== ME);
  const activeDays = new Set(inbound.map((m) => (m.at ? fmtDate(m.at) : ""))).size;
  if (inbound.length < settings.minInboundForHint || activeDays < settings.minDaysForHint) return 3;

  // Ab hier: Andeuten erlaubt. Vorschlagen erst, wenn schon angedeutet wurde.
  if (st.phase < 4) return 4;
  return 6;
}

/** Eine Phase pro Antwort, nie über das Erlaubte hinaus. */
export function clampPhase(current: number, wanted: number, max: number): number {
  return Math.max(1, Math.min(wanted, current + 1, max));
}

/** Prüft eine KI-Entscheidung gegen die Regeln. Gibt Fehlertext zurück, oder null. */
export function violates(d: Decision, max: number): string | null {
  if (d.action === "reply" && d.messages.length === 0) return "action reply ohne messages";
  if (d.proposedMeetup && max < 5)
    return `Treffen vorgeschlagen, aber erlaubt ist höchstens Phase ${max} (${PHASES[max]}). Kein Treffen vorschlagen.`;
  return null;
}

/** Neuer Status nach einer (gültigen) Entscheidung. */
export function nextStatus(st: ChatStatus, d: Decision, max: number, now = new Date()): ChatStatus {
  const next: ChatStatus = { ...st, phase: clampPhase(st.phase, d.phase, max) };
  if (d.proposedMeetup) next.meetAsks += 1;
  if (d.meetupResponse === "no") {
    next.declines += 1;
    next.lastDecline = fmtDate(now);
    next.phase = Math.min(next.phase, 3);
  }
  if (d.meetupResponse === "yes" && st.phase >= 5) next.phase = Math.max(next.phase, 6);
  return next;
}
