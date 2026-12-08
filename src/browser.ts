import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { config } from "./config.js";

export interface Session {
  page: Page;
  /** Trennt nur die Verbindung – dein Chrome bleibt offen. */
  close: () => Promise<void>;
}

/**
 * Verbindet sich mit deinem laufenden Chrome (scripts/start-chrome.sh).
 * Es wird kein neuer, „frischer“ Browser gestartet: Login, Cookies und
 * Verlauf sind die aus deinem normalen Profil.
 */
export async function connect(): Promise<Session> {
  let browser: Browser;
  try {
    // noDefaults: kein erzwungenes Farbschema, keine Fokus-Emulation – sonst flackert dein Chrome bei jedem Verbinden hell/dunkel.
    browser = await chromium.connectOverCDP(config.cdpUrl, { noDefaults: true });
  } catch {
    throw new Error(
      `Kein Chrome unter ${config.cdpUrl} erreichbar.\n` +
        `Starte Chrome zuerst mit:  npm run chrome\n` +
        `(und logg dich dort einmal bei Snapchat Web ein).`,
    );
  }

  // Nur der Standard-Kontext hat Profil-Cookies; newContext() wäre ein leeres Inkognito-Fenster ohne Login.
  const context: BrowserContext | undefined = browser.contexts()[0];
  if (!context) {
    await browser.close();
    throw new Error(`Chrome unter ${config.cdpUrl} hat kein Profilfenster. Starte es mit:  npm run chrome`);
  }
  let page = context.pages().find((p) => p.url().includes("snapchat.com"));
  if (!page) {
    page = await context.newPage();
    await page.goto(config.snapchatUrl, { waitUntil: "domcontentloaded" });
  }
  // Nur nach vorne holen, wenn der Tab gar nicht sichtbar ist – sonst springt Chrome bei jedem Befehl vor andere Fenster.
  if (await page.evaluate(() => document.hidden)) await page.bringToFront();

  return {
    page,
    // Bei CDP-Verbindungen trennt close() nur die Verbindung.
    close: () => browser.close(),
  };
}
