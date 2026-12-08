import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { config } from "./config.js";
import { find, selectors, type SelectorKey } from "./snapchat/selectors.js";

/**
 * Schreibt einen Schnappschuss der Seite nach debug/<zeit>/, damit wir die
 * Selektoren an die echte Snapchat-Seite anpassen können:
 *   screenshot.png, page.html, aria.yml (Rollen/Namen), report.txt
 * Tipp: vorher einen Chat öffnen, dann sieht man auch Eingabefeld + Nachrichten.
 */
export async function inspect(page: Page, opts: { screenshot?: boolean; quiet?: boolean } = {}): Promise<string> {
  const dir = join(config.debugDir, new Date().toISOString().replace(/[:.]/g, "-"));
  mkdirSync(dir, { recursive: true });

  if (opts.screenshot ?? true) await page.screenshot({ path: join(dir, "screenshot.png") });
  writeFileSync(join(dir, "page.html"), await page.content());
  writeFileSync(join(dir, "aria.yml"), await page.locator("body").ariaSnapshot());

  const lines: string[] = [`URL: ${page.url()}`, ""];
  for (const key of Object.keys(selectors) as SelectorKey[]) {
    const loc = await find(page, key);
    const n = loc ? await loc.count() : 0;
    lines.push(`${n ? "✅" : "❌"} ${key}: ${n} Treffer  [${selectors[key].join(" | ")}]`);
    if (loc && n) {
      const sample = (await loc.first().innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 80);
      lines.push(`     erstes: „${sample}“`);
    }
  }
  lines.push("", "Alle Eingabefelder:");
  for (const el of await page.locator('[contenteditable="true"], textarea, input[type="text"]').all()) {
    const attrs = await el.evaluate((e) =>
      [...e.attributes].map((a) => `${a.name}="${a.value.slice(0, 40)}"`).join(" "),
    );
    lines.push(`   <${await el.evaluate((e) => e.tagName.toLowerCase())} ${attrs}>`);
  }
  writeFileSync(join(dir, "report.txt"), lines.join("\n") + "\n");
  if (!opts.quiet) console.log(lines.join("\n"));
  return dir;
}
