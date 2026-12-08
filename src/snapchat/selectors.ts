import { existsSync, readFileSync } from "node:fs";
import type { Locator, Page } from "playwright-core";
import { config } from "../config.js";

/**
 * ALLE Stellen, an denen wir die Snapchat-Weboberfläche anfassen.
 *
 * Jeder Eintrag ist eine Liste von Playwright-Selektoren; der erste, der auf
 * der Seite etwas findet, gewinnt. Ändert Snapchat die Seite, wird nur hier
 * (oder in selectors.json) nachgebessert – sonst nirgends.
 *
 * ⚠️ Startwerte, bewusst semantisch (Rollen, Platzhalter, contenteditable)
 * statt generierter CSS-Klassen. Mit `npm run inspect` gegen die echte
 * Seite prüfen und in selectors.json anpassen.
 */
export const defaultSelectors = {
  /** Ein Eintrag in der Chatliste links. */
  chatListItem: ['[role="listitem"]', '[role="list"] > *'],
  /** Eingabefeld unten im geöffneten Chat. */
  messageInput: [
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="true"]',
    'textarea[placeholder]',
  ],
  /** Bereich des geöffneten Chats mit den Nachrichten. */
  conversation: ['[role="log"]', 'main ul', "main"],
  /** Eine Nachrichtengruppe (Absender + seine Nachrichten). Snapchat verschachtelt li → nur äußere. */
  messageGroup: ["li:not(li li)"],
  /** Absendername innerhalb einer Gruppe (z. B. „ICH“ oder „Max“); nur die erste Zeile zählt, darunter steht die Uhrzeit. */
  messageSender: ["header", "span:first-child"],
  /** Einzelne Textnachricht innerhalb einer Gruppe. */
  messageText: ['span[dir="auto"]', "p"],
  /** Snap-Ansicht (Vollbild), um zu erkennen, dass ein Snap offen ist. */
  snapViewer: ['[role="dialog"]', "video", 'img[src^="blob:"]'],
};

export type SelectorKey = keyof typeof defaultSelectors;

/** Status-Texte in der Chatliste (Deutsch + Englisch). */
export const statusText = {
  newSnap: [/neuer snap/i, /new snap/i],
  newChat: [/neuer chat/i, /new chat/i, /neue nachricht/i],
  /** So heißt man selbst im Verlauf. */
  me: [/^ich$/i, /^me$/i],
};

function loadOverrides(): Partial<Record<SelectorKey, string[]>> {
  if (!existsSync(config.selectorsFile)) return {};
  return JSON.parse(readFileSync(config.selectorsFile, "utf8"));
}

export const selectors: Record<SelectorKey, string[]> = {
  ...defaultSelectors,
  ...loadOverrides(),
};

/** Liefert den ersten Selektor, der innerhalb von `root` etwas findet. */
export async function find(root: Page | Locator, key: SelectorKey): Promise<Locator | null> {
  for (const sel of selectors[key]) {
    const loc = root.locator(sel);
    if ((await loc.count()) > 0) return loc;
  }
  return null;
}

export async function findOrThrow(root: Page | Locator, key: SelectorKey): Promise<Locator> {
  const loc = await find(root, key);
  if (!loc) {
    throw new Error(
      `Selektor „${key}“ findet nichts (${selectors[key].join(" | ")}).\n` +
        `→ npm run inspect ausführen und in selectors.json anpassen.`,
    );
  }
  return loc;
}
