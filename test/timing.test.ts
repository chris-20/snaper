import { test } from "node:test";
import assert from "node:assert/strict";
import { betweenBurstsDelay, keystrokeDelays, readingDelay, sessionMood, splitIntoBursts, thinkingDelay, typingPlan, type Keystroke } from "../src/human/timing.js";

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
    assert.ok(m >= 0.7 && m <= 1.3, `mood=${m}`);
  }
});

test("betweenBurstsDelay wird bei longPauseChance=1 zur langen Pause", () => {
  assert.ok(betweenBurstsDelay(seeded(), 1) >= 10_000);
  assert.ok(betweenBurstsDelay(seeded(), 0) < 10_000);
});

const replay = (plan: Keystroke[]) =>
  plan.reduce((acc, k) => (k.key === "Backspace" ? acc.slice(0, -1) : [...acc, k.key]), [] as string[]).join("");

test("Vertipper werden korrigiert – am Ende steht exakt der Text", () => {
  const text = "Hey, hast du am Wochenende Zeit? 😄\nVielleicht Samstag";
  let typos = 0;
  for (let i = 1; i < 300; i++) {
    const plan = typingPlan(text, seeded(i), 1);
    assert.equal(replay(plan), text);
    if (plan.some((k) => k.key === "Backspace")) typos++;
  }
  // ~3 % pro Buchstabe bei ~45 Buchstaben → in gut der Hälfte der Nachrichten ein Vertipper
  assert.ok(typos > 100 && typos < 280, `Nachrichten mit Vertipper: ${typos}/300`);
});

test("Vertipper ist eine Nachbartaste und wird übers Wortende nicht hinausgeschleppt", () => {
  const plan = typingPlan("ja", () => 0, 1, 1); // rng 0 → immer Vertipper, sofort bemerkt
  assert.deepEqual(plan.map((k) => k.key), ["h", "Backspace", "j", "s", "Backspace", "a"]);
});

test("Ohne typoRate kein Backspace", () => {
  assert.ok(!typingPlan("hallo wie gehts", seeded(), 1, 0).some((k) => k.key === "Backspace"));
});
