import { test } from "node:test";
import assert from "node:assert/strict";
import { betweenBurstsDelay, keystrokeDelays, readingDelay, sessionMood, splitIntoBursts, thinkingDelay } from "../src/human/timing.js";

const seeded = (seed = 42) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

test("Tippgeschwindigkeit liegt im menschlichen Bereich", () => {
  const text = "hey was geht so, alles gut bei dir?";
  const d = keystrokeDelays(text, seeded());
  assert.equal(d.length, [...text].length);
  assert.ok(d.every((x) => x >= 30));
  const cpm = (text.length / (d.reduce((a, b) => a + b, 0) / 1000)) * 60;
  // ~25–70 Wörter/Minute ≈ 125–350 Zeichen/Minute
  assert.ok(cpm > 125 && cpm < 350, `Zeichen/Minute: ${cpm}`);
});

test("Emojis zählen als ein Zeichen", () => {
  assert.equal(keystrokeDelays("ok 👍", seeded()).length, 4);
});

test("Lese- und Denkzeit wachsen mit der Länge", () => {
  const r = () => 0.5;
  assert.ok(readingDelay("ein ganz langer text mit vielen wörtern drin", r) > readingDelay("hi", r));
  assert.ok(thinkingDelay("x".repeat(100), r) > thinkingDelay("ok", r));
});

test("Leerzeilen trennen Nachrichten", () => {
  assert.deepEqual(splitIntoBursts("hey\n\nwas machst du\nheute?\n\n  "), ["hey", "was machst du\nheute?"]);
});

test("Mood skaliert alle Timings monoton", () => {
  const text = "hallo wie gehts dir heute abend?";
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  assert.ok(sum(keystrokeDelays(text, seeded(), 0.5)) < sum(keystrokeDelays(text, seeded(), 1.5)));
  assert.ok(readingDelay(text, seeded(), 0.5) < readingDelay(text, seeded(), 1.5));
  assert.ok(thinkingDelay(text, seeded(), 0.5) < thinkingDelay(text, seeded(), 1.5));
});

test("sessionMood bleibt im Fenster", () => {
  for (let i = 0; i < 50; i++) {
    const m = sessionMood(seeded(i + 1));
    assert.ok(m >= 0.6 && m <= 1.6, `mood=${m}`);
  }
});

test("betweenBurstsDelay wird bei longPauseChance=1 zur langen Pause", () => {
  assert.ok(betweenBurstsDelay(seeded(), 1) >= 10_000);
  assert.ok(betweenBurstsDelay(seeded(), 0) < 10_000);
});
