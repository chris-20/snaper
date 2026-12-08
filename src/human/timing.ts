/**
 * Natürliches Timing: Lesen, Überlegen, Tippen.
 * Reine Funktionen mit austauschbarem Zufall → testbar.
 */
export type Rng = () => number;

/** Zufallszahl im Bereich [min, max]. */
export const between = (rng: Rng, min: number, max: number) => min + rng() * (max - min);

/** Grob normalverteilt (Mittel aus 3 Zufallszahlen), für weniger „glatte“ Werte. */
export const around = (rng: Rng, mean: number, spread: number) =>
  mean + ((rng() + rng() + rng()) / 3 - 0.5) * 2 * spread;

/**
 * Grundtempo dieser Sitzung: mal entspannter, mal fahriger. Skaliert alle Delays.
 * ~0.7 bis ~1.4 (grob normalverteilt um 1).
 */
export function sessionMood(rng: Rng = Math.random): number {
  return Math.max(0.6, Math.min(1.6, around(rng, 1.0, 0.3)));
}

/** Wie lange das Lesen einer eingegangenen Nachricht dauert (ms). */
export function readingDelay(text: string, rng: Rng = Math.random, mood = 1): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  // ~250 Wörter/Minute + kurzer Blick aufs Handy
  return Math.round((800 + words * 240 + between(rng, 0, 1500)) * mood);
}

/** Kurzes Überlegen vor dem Antworten (ms). */
export function thinkingDelay(reply: string, rng: Rng = Math.random, mood = 1): number {
  return Math.round((between(rng, 1200, 3500) + Math.min(reply.length, 200) * 15) * mood);
}

/**
 * Verzögerung pro Zeichen beim Tippen (ms), ca. 35–55 Wörter/Minute.
 * Nach Satzzeichen und Leerzeichen etwas länger, ab und zu eine Denkpause.
 */
export function keystrokeDelays(text: string, rng: Rng = Math.random, mood = 1): number[] {
  const base = between(rng, 190, 290) * mood; // Grundtempo dieser Nachricht (~40–60 WpM)
  return [...text].map((ch) => {
    let d = around(rng, base, base * 0.45);
    if (ch === " ") d += between(rng, 10, 60);
    if (/[.,!?;:]/.test(ch)) d += between(rng, 80, 250);
    if (rng() < 0.03) d += between(rng, 400, 1200); // kurzes Stocken
    return Math.max(30, Math.round(d));
  });
}

/**
 * Teilt eine Antwort in mehrere kurze Nachrichten, wie man im Chat schreibt:
 * Leerzeilen trennen Nachrichten. Einzelne Zeilenumbrüche bleiben bestehen.
 */
export function splitIntoBursts(reply: string): string[] {
  return reply
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Pause zwischen zwei Nachrichten eines Bursts (ms).
 * Mit kleiner Wahrscheinlichkeit „kurz weg vom Handy": 10–60 s.
 */
export function betweenBurstsDelay(rng: Rng = Math.random, longPauseChance = 0, mood = 1): number {
  if (rng() < longPauseChance) return Math.round(between(rng, 10_000, 60_000) * mood);
  return Math.round(between(rng, 500, 2200) * mood);
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
