import type { Locator, Page } from "playwright-core";
import { humanClick } from "./mouse.js";
import { sleep, typingPlan, type Rng } from "./timing.js";

/**
 * Tippt `text` Zeichen für Zeichen, mit wechselndem Tempo und gelegentlichen
 * Vertippern, die gleich wieder gelöscht werden.
 * Zeilenumbrüche werden als Shift+Enter getippt (Enter würde senden).
 */
export async function typeLikeHuman(
  page: Page,
  input: Locator,
  text: string,
  rng: Rng = Math.random,
  mood = 1,
): Promise<void> {
  // Cursor steht schon im Feld (z. B. zweite Nachricht hintereinander) → einfach weitertippen.
  const focused = await input.evaluate((el) => el.contains(document.activeElement)).catch(() => false);
  if (!focused) await humanClick(page, input, rng, mood);
  for (const { key, delay } of typingPlan(text, rng, mood)) {
    await sleep(delay);
    if (key === "\n") await page.keyboard.press("Shift+Enter");
    else if (key === "Backspace") await page.keyboard.press("Backspace");
    else await page.keyboard.type(key);
  }
}
