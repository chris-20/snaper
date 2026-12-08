import { between, type Rng } from "../human/timing.js";
import type { Settings } from "../settings.js";

const MIN = 60_000;
const HOUR = 60 * MIN;

const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};
const inRange = (t: number, from: number, until: number) =>
  from <= until ? t >= from && t < until : t >= from || t < until; // über Mitternacht

/** Wochentag 1=Mo … 7=So */
const isoDay = (d: Date) => ((d.getDay() + 6) % 7) + 1;

export function isAsleep(d: Date, s: Settings): boolean {
  return inRange(d.getHours() * 60 + d.getMinutes(), toMin(s.sleepFrom), toMin(s.sleepUntil));
}

export function isBusy(d: Date, s: Settings): boolean {
  const t = d.getHours() * 60 + d.getMinutes();
  return s.busy.some((b) => b.days.includes(isoDay(d)) && inRange(t, toMin(b.from), toMin(b.until)));
}

export const isAvailable = (d: Date, s: Settings) => !isAsleep(d, s) && !isBusy(d, s);

/**
 * Nächster Zeitpunkt, an dem man am Handy wäre. Liegt `d` in Schlaf-/Busy-Zeit,
 * kommt nach dem Ende noch ein zufälliges „bis man draufschaut“ dazu.
 */
export function nextAvailable(d: Date, s: Settings, rng: Rng = Math.random): Date {
  if (isAvailable(d, s)) return d;
  const t = new Date(d);
  for (let i = 0; i < 4 * 24 * 7 && !isAvailable(t, s); i++) t.setTime(t.getTime() + 15 * MIN);
  return new Date(t.getTime() + between(rng, 5, 75) * MIN);
}

/** Lognormal-artige Zufallszahl: meist nah am Median, manchmal deutlich länger. */
function skewed(rng: Rng, medianMs: number, spread = 0.8): number {
  const u = Math.max(1e-6, rng());
  const v = rng();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return medianMs * Math.exp(z * spread);
}

export interface DelayInput {
  now: Date;
  /** Wann wir zuletzt geschrieben haben (falls bekannt). */
  lastOutAt?: Date;
  /** Wann wir die neue Nachricht bemerkt haben. */
  noticedAt: Date;
  /** Neuer Kontakt ohne eigene Nachricht bisher. */
  firstContact: boolean;
}

export interface Plan {
  dueAt: Date;
  why: string;
}

/**
 * Wann antworten? Spiegelt das Tempo des Gegenübers:
 * - live (Antwort kam kurz nach unserer): 20 s – ein paar Minuten
 * - sonst grob so lange, wie das Gegenüber gebraucht hat (2 Min. – 3 Std.)
 * - manchmal sieht man es erst viel später
 * - nie in Schlaf- oder Busy-Zeiten
 */
export function planReply(inp: DelayInput, s: Settings, rng: Rng = Math.random): Plan {
  const theirGap = inp.lastOutAt ? inp.noticedAt.getTime() - inp.lastOutAt.getTime() : undefined;
  let delay: number;
  let why: string;

  if (theirGap !== undefined && theirGap < s.liveWindowMin * MIN && rng() >= s.liveBreakChance) {
    // Reale Antwortzeiten: Häufung um ~1 Min., langer Schwanz (Studien zu SMS/IM).
    delay = Math.min(skewed(rng, 90_000, 0.9), 12 * MIN);
    why = "live";
  } else if (theirGap !== undefined && theirGap < s.liveWindowMin * MIN) {
    delay = Math.min(skewed(rng, 12 * MIN, 0.7), 60 * MIN);
    why = "live+kurz weg";
  } else if (inp.firstContact || theirGap === undefined) {
    delay = Math.min(skewed(rng, 25 * MIN, 0.9), 4 * HOUR);
    why = "neu";
  } else {
    const mirrored = theirGap * between(rng, 0.4, 1.1);
    delay = Math.min(Math.max(skewed(rng, mirrored, 0.5), 2 * MIN), 3 * HOUR);
    why = "gespiegelt";
  }

  if (!why.startsWith("live") && rng() < s.lateChance) {
    delay += between(rng, 1, 4) * HOUR;
    why += "+später gesehen";
  }

  const raw = new Date(inp.now.getTime() + delay);
  const dueAt = nextAvailable(raw, s, rng);
  if (dueAt.getTime() !== raw.getTime()) why += "+nicht verfügbar";
  return { dueAt, why };
}

/**
 * Ab wann einmal nachgehakt wird: zufällig zwischen followUpMinH und followUpMaxH nach unserer letzten
 * Nachricht – aber für denselben Stand immer gleich (Seed = Zeitpunkt), damit es nicht bei jedem Durchlauf neu gewürfelt wird.
 */
export function followUpDue(lastOutAt: Date, s: Settings): Date {
  const seed = (Math.sin(lastOutAt.getTime() / 60_000) * 10_000) % 1;
  const hours = s.followUpMinH + Math.abs(seed) * (s.followUpMaxH - s.followUpMinH);
  return new Date(lastOutAt.getTime() + hours * HOUR);
}
