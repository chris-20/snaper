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
 * 0.7 bis 1.3, glockenförmig um 1 (around() bleibt immer in mean ± spread).
 */
export function sessionMood(rng: Rng = Math.random): number {
  return around(rng, 1.0, 0.3);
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
 * Jedes Wort hat sein eigenes Tempo (kurze Wörter flüssiger), nach Satzzeichen
 * und Leerzeichen etwas länger, ab und zu eine Denkpause.
 */
export function keystrokeDelays(text: string, rng: Rng = Math.random, mood = 1): number[] {
  const base = between(rng, 190, 290) * mood; // Grundtempo dieser Nachricht (~40–60 WpM)
  let word = 1;
  return [...text].map((ch, i, chars) => {
    if (i === 0 || /\s/.test(chars[i - 1])) {
      const len = text.slice(i).search(/\s|$/);
      word = around(rng, len <= 3 ? 0.8 : 1, 0.3); // „ich“, „du“ gehen schneller als „Wochenende“
    }
    let d = around(rng, base * word, base * 0.35);
    if (ch === " ") d += between(rng, 10, 60);
    if (/[.,!?;:]/.test(ch)) d += between(rng, 80, 250);
    if (rng() < 0.03) d += between(rng, 400, 1200); // kurzes Stocken
    return Math.max(30, Math.round(d));
  });
}

/** Ein Tastenanschlag: Zeichen, "\n" (Shift+Enter) oder "Backspace". */
export interface Keystroke { key: string; delay: number }

const QWERTZ = ["qwertzuiopü", "asdfghjklöä", "yxcvbnm"];
/** Nachbartaste auf derselben Reihe (deutsches Layout), Groß-/Kleinschreibung bleibt. */
function neighborKey(ch: string, rng: Rng): string | undefined {
  const lower = ch.toLowerCase();
  const row = QWERTZ.find((r) => r.includes(lower));
  if (!row) return;
  const i = row.indexOf(lower);
  const opts = [row[i - 1], row[i + 1]].filter(Boolean);
  const k = opts[Math.floor(rng() * opts.length)];
  return ch === lower ? k : k.toUpperCase();
}

/**
 * Plant das Tippen inkl. Vertippern: mit `typoRate` pro Buchstabe eine Nachbartaste,
 * bemerkt nach 0–2 weiteren Zeichen (im selben Wort), kurz stocken, löschen, neu tippen.
 * Hastige Sitzung (mood < 1) vertippt sich öfter. Ergebnis tippt immer exakt `text`.
 */
export function typingPlan(text: string, rng: Rng = Math.random, mood = 1, typoRate = 0.03): Keystroke[] {
  const chars = [...text];
  const delays = keystrokeDelays(text, rng, mood);
  const out: Keystroke[] = [];
  for (let i = 0; i < chars.length; i++) {
    const wrong = rng() < typoRate / mood ? neighborKey(chars[i], rng) : undefined;
    if (!wrong) { out.push({ key: chars[i], delay: delays[i] }); continue; }
    // weiter tippen bis zum Bemerken, aber nicht übers Wortende hinaus
    let extra = Math.floor(rng() * 3);
    while (extra > 0 && (i + extra >= chars.length || /\s/.test(chars[i + extra]))) extra--;
    out.push({ key: wrong, delay: delays[i] });
    for (let j = 1; j <= extra; j++) out.push({ key: chars[i + j], delay: delays[i + j] });
    const fix = Math.round(between(rng, 250, 700) * mood); // „Moment, falsch“
    for (let j = 0; j <= extra; j++) out.push({ key: "Backspace", delay: j ? Math.round(between(rng, 70, 160)) : fix });
    for (let j = 0; j <= extra; j++) out.push({ key: chars[i + j], delay: delays[i + j] });
    i += extra;
  }
  return out;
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
