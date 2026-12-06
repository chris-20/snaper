import type { Locator, Page } from "playwright-core";
import { keystrokeDelays, sleep, type Rng } from "./timing.js";

/**
 * Tippt `text` Zeichen für Zeichen in das bereits fokussierte Feld.
 * Zeilenumbrüche werden als Shift+Enter getippt (Enter würde senden).
 */
export async function typeLikeHuman(
  page: Page,
  input: Locator,
  text: string,
  rng: Rng = Math.random,
): Promise<void> {
  await input.click();
  const delays = keystrokeDelays(text, rng);
  const chars = [...text];
  for (let i = 0; i < chars.length; i++) {
    await sleep(delays[i]);
    if (chars[i] === "\n") await page.keyboard.press("Shift+Enter");
    else await page.keyboard.type(chars[i]);
  }
}
