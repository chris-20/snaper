import { test } from "node:test";
import assert from "node:assert/strict";
import { planMove } from "../src/human/mouse.js";

const seeded = (seed = 42) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

const box = { x: 100, y: 200, width: 120, height: 40 };

test("Zielpunkt liegt immer in der Box (30–70 %)", () => {
  for (let i = 1; i < 100; i++) {
    const p = planMove(box, seeded(i)).final;
    assert.ok(p.x >= 136 && p.x <= 184, `x=${p.x}`);
    assert.ok(p.y >= 212 && p.y <= 228, `y=${p.y}`);
  }
});

test("Schrittzahl skaliert mit mood", () => {
  const slow = planMove(box, seeded(), 1.5).final.steps;
  const fast = planMove(box, seeded(), 0.5).final.steps;
  assert.ok(slow > fast, `slow=${slow} fast=${fast}`);
});

test("Overshoot kommt mit kleiner Wahrscheinlichkeit", () => {
  let n = 0;
  for (let i = 1; i < 500; i++) if (planMove(box, seeded(i)).overshoot) n++;
  // Erwartung ~15 %; großzügiges Fenster, damit kein flaky Test.
  assert.ok(n > 30 && n < 150, `overshoots: ${n}/500`);
});
