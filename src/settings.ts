import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Verhaltens-Einstellungen. Überschreibbar in einstellungen.json (gleiche Keys).
 */
export const defaultSettings = {
  /** Wer die Antworten schreibt: "claude" (Claude Code CLI) oder "manual" (du im Terminal). */
  responder: "claude" as "claude" | "manual",
  /** Modell für Claude Code (leer = Standard der CLI), z. B. "sonnet" oder "opus". */
  model: "",
  /** Nur anzeigen, nichts senden. */
  dryRun: false,

  // ---- Phasen-Regeln (hart, gelten unabhängig von der KI) ----
  /** Erst andeuten (Phase 4), wenn so viele Nachrichten vom Gegenüber kamen … */
  minInboundForHint: 50,
  /** … und an so vielen verschiedenen Tagen geschrieben wurde. */
  minDaysForHint: 5,
  /** Nach einer Absage so viele Tage keine neue Treffen-Frage. */
  cooldownDaysAfterDecline: 10,
  /** Nach so vielen Absagen nie wieder von sich aus fragen. */
  maxDeclines: 2,

  // ---- Zeiten ----
  /** Schlafenszeit (lokal, "HH:MM"). In dieser Zeit wird nie geantwortet. */
  sleepFrom: "23:30",
  sleepUntil: "08:00",
  /** Feste Zeiten ohne Handy, z. B. Arbeit. Tage: 1=Mo … 7=So. */
  busy: [{ days: [1, 2, 3, 4, 5], from: "09:00", until: "12:00" }] as { days: number[]; from: string; until: string }[],
  /** Wahrscheinlichkeit, eine Nachricht erst deutlich später zu sehen. */
  lateChance: 0.18,
  /** Wie lange ein Chat als „live“ gilt (beide schreiben schnell hin und her), Minuten. */
  liveWindowMin: 6,
  /** Live hin und her: so lange (Sekunden) nach dem Senden im Chat bleiben und auf Antwort warten, dann raus. */
  liveStayMinSec: 40,
  liveStayMaxSec: 150,
  /** Auch mitten im Hin und Her ist man mal kurz weg (Antwort erst nach Minuten statt Sekunden). */
  liveBreakChance: 0.25,
  /** Nach jeder Live-Antwort: Wahrscheinlichkeit, den Chat zu verlassen statt weiter drin zu warten. */
  liveLeaveChance: 0.3,
  /** Einmal nachhaken, wenn so viele Stunden nach unserer letzten Nachricht nichts kam (zufällig dazwischen). */
  followUpMinH: 20,
  followUpMaxH: 44,

  /** Chats, die der Bot nie anfasst (keine echten Personen). Zum Testen z. B. „My AI“ rausnehmen. */
  ignoreChats: ["Team Snapchat", "My AI"] as string[],

  /** Wahrscheinlichkeit, mehrere Nachrichten zu einer zusammenzufassen (KI schreibt gern 2). */
  mergeChance: 0, // Claude entscheidet selbst über 1 oder 2 Nachrichten

  // ---- Watch-Schleife ----
  /** Der Bot wacht bei Änderungen der Chatliste auf. Dies ist nur das Sicherheitsnetz, falls keine Änderung erkannt wird. */
  pollMinSec: 240,
  pollMaxSec: 480,
};

export type Settings = typeof defaultSettings;

/** `key` = Chat-Schlüssel, bei Doppelten „Name (2)“: zählt der Anzeigename. */
export const isIgnored = (s: Settings, key: string) => s.ignoreChats.includes(key.replace(/ \(\d+\)$/, ""));

export function loadSettings(file = resolve(process.env.SNAPER_SETTINGS ?? "einstellungen.json")): Settings {
  const s: Settings = { ...defaultSettings };
  if (existsSync(file)) Object.assign(s, JSON.parse(readFileSync(file, "utf8")));
  if (process.env.SNAPER_DRY_RUN) s.dryRun = process.env.SNAPER_DRY_RUN !== "0";
  if (process.env.SNAPER_RESPONDER) s.responder = process.env.SNAPER_RESPONDER as Settings["responder"];
  if (process.env.SNAPER_MODEL) s.model = process.env.SNAPER_MODEL;
  return s;
}
