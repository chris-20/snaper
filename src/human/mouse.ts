import type { Locator, Page } from "playwright-core";
import { between, sleep, type Rng } from "./timing.js";

export interface Box { x: number; y: number; width: number; height: number }
export interface MovePlan {
  overshoot?: { x: number; y: number; steps: number; pauseMs: number };
  final: { x: number; y: number; steps: number };
  settleMs: number;
}

/**
 * Plant eine Mausbewegung ins Zielelement: leicht off-center, ggf. mit Overshoot.
 * Rein funktional → testbar mit seeded Rng.
 */
export function planMove(box: Box, rng: Rng = Math.random, mood = 1): MovePlan {
  const x = box.x + box.width * (0.3 + rng() * 0.4);
  const y = box.y + box.height * (0.3 + rng() * 0.4);
  const steps = Math.round((8 + rng() * 14) * mood);
  const plan: MovePlan = {
    final: { x, y, steps: Math.max(4, steps) },
    settleMs: Math.round(between(rng, 80, 250) * mood),
  };
  if (rng() < 0.15) {
    const dx = (rng() - 0.5) * 60;
    const dy = (rng() - 0.5) * 40;
    plan.overshoot = {
      x: x + dx,
      y: y + dy,
      steps: Math.max(4, Math.round(steps * 0.6)),
      pauseMs: Math.round(between(rng, 90, 220) * mood),
    };
  }
  return plan;
}

/** Bewegt die Maus menschlich zu `box`. Playwright interpoliert zwischen den Punkten. */
export async function moveToBox(page: Page, box: Box, rng: Rng = Math.random, mood = 1): Promise<Box> {
  const plan = planMove(box, rng, mood);
  if (plan.overshoot) {
    await page.mouse.move(plan.overshoot.x, plan.overshoot.y, { steps: plan.overshoot.steps });
    await sleep(plan.overshoot.pauseMs);
  }
  await page.mouse.move(plan.final.x, plan.final.y, { steps: plan.final.steps });
  await sleep(plan.settleMs);
  return box;
}

/**
 * Klickt ein Element so, wie ein Mensch klicken würde: Maus hinfahren, ggf.
 * leicht übers Ziel, dann klicken (eigener Down/Up statt instant).
 * Fällt bei unsichtbaren Boxen auf `target.click()` zurück.
 */
export async function humanClick(page: Page, target: Locator, rng: Rng = Math.random, mood = 1): Promise<void> {
  await target.scrollIntoViewIfNeeded().catch(() => {});
  const box = await target.boundingBox();
  if (!box) { await target.click(); return; }
  await moveToBox(page, box, rng, mood);
  await page.mouse.down();
  await sleep(between(rng, 40, 120));
  await page.mouse.up();
}
