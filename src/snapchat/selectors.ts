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
  conversation: ['ul[id^="cv-"]', '[role="log"]', 'main ul', "main"],
  /** Eine Nachrichtengruppe (Absender + seine Nachrichten). Snapchat verschachtelt li → nur äußere. */
  messageGroup: ["li:not(li li)"],
  /** Absendername innerhalb einer Gruppe (z. B. „ICH“ oder „Max“); nur die erste Zeile zählt, darunter steht die Uhrzeit. */
  messageSender: ["header", "span:first-child"],
  /** Eine einzelne Nachricht in einer Gruppe (echt: li in der Gruppe; li li li wären Reaktionen darunter). */
  messageItem: ["li:not(li li li)"],
  /** Text einer Nachricht. */
  messageText: ['span[dir="auto"]', "p"],
  /** Nachrichten ohne Text: werden im Verlauf als Platzhalter geführt, damit die Antwort darauf eingehen kann. */
  mediaAudio: ["audio"],
  mediaVideo: ["video"],
  mediaImage: ["img"],
  /** Snapchat meldet ein fehlgeschlagenes Senden im Verlauf (Texte aus der Sprachdatei). */
  sendFailed: [
    "text=/^(Nachricht konnte nicht gesendet werden|Senden fehlgeschlagen|Versenden fehlgeschlagen|Failed to send.*|Message failed to send)$/i >> visible=true",
  ],
  /** Ungesehener Snap im offenen Chat („Neuer Snap · Klicke zum Ansehen“). */
  snapTile: ["text=/^(Klicke zum Ansehen|Click to view|Tap to view)$/i"],
  /**
   * Chat stand lange offen ohne Aktivität: Verlauf ist dann aria-hidden + unsichtbar (innerText leer),
   * das Eingabefeld aber noch da. Klick auf den Hinweis holt den Verlauf zurück.
   */
  absentNotice: [
    "text=/^(Du bist nicht mehr anwesend\\.|Klicke, um diese Konversation zu öffnen!?)$/i >> visible=true",
    // sprachunabhängig: Überschrift neben dem versteckten Verlauf
    'div:has(> ul[id^="cv-"][aria-hidden="true"]) h3 >> visible=true',
  ],
  /** Bild/Video im offenen Snap-Betrachter. */
  snapMedia: ["video", 'img[src^="blob:"]', "img"],
  /** Snap-Ansicht über dem Chat (echt: aria-label="Medieninhalt" mit blob-Bild/-Video). */
  snapViewer: ['[aria-label="Medieninhalt"]', '[aria-label="Media content"]', '[role="dialog"]'],
};

export type SelectorKey = keyof typeof defaultSelectors;

/** Status-Texte in der Chatliste (Deutsch + Englisch). */
export const statusText = {
  // Texte aus Snapchats Sprachdatei. „Neuer Snap auf Handy“ lässt sich im Web nicht ansehen.
  newSnap: [/neuer snap(?! auf handy)/i, /neue chats und snaps/i, /new snaps?(?! on phone)/i],
  newChat: [/neuer chat/i, /neue chats/i, /new chats?/i, /neue nachricht/i, /neue sprachnachricht/i],
  /** Letzte Nachricht kam vom Gegenüber und ist schon gelesen (z. B. Bot wurde mitten im Chat beendet). */
  received: [/^empfangen/i, /^received/i],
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

/** Wie `find`, wartet aber bis zu `timeoutMs`, bis die Seite fertig gerendert hat. */
export async function waitFind(root: Page | Locator, key: SelectorKey, timeoutMs = 6000): Promise<Locator | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const loc = await find(root, key);
    if (loc || Date.now() >= deadline) return loc;
    await new Promise((r) => setTimeout(r, 200));
  }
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
