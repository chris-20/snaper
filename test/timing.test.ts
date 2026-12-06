import { test } from "node:test";
import assert from "node:assert/strict";
import { keystrokeDelays, readingDelay, splitIntoBursts, thinkingDelay } from "../src/human/timing.js";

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
