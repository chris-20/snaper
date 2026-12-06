import { homedir } from "node:os";
import { join, resolve } from "node:path";

/** Zentrale Einstellungen. Alles per Umgebungsvariable überschreibbar. */
export const config = {
  /** Chrome, das mit scripts/start-chrome.sh gestartet wurde, lauscht hier. */
  cdpUrl: process.env.SNAPER_CDP_URL ?? "http://127.0.0.1:9222",
  /** Eigenes Chrome-Profil (Cookies/Login bleiben erhalten). */
  profileDir: process.env.SNAPER_PROFILE_DIR ?? join(homedir(), ".snaper", "chrome-profile"),
  snapchatUrl: process.env.SNAPER_URL ?? "https://www.snapchat.com/web",
  chatsDir: resolve(process.env.SNAPER_CHATS_DIR ?? "chats"),
  debugDir: resolve("debug"),
  /** Optionale Datei, um Selektoren ohne Code-Änderung anzupassen. */
  selectorsFile: resolve(process.env.SNAPER_SELECTORS ?? "selectors.json"),
  /** Abfrage-Intervall im Watch-Modus (Sekunden, zufällig dazwischen). */
  pollMinSec: Number(process.env.SNAPER_POLL_MIN ?? 20),
  pollMaxSec: Number(process.env.SNAPER_POLL_MAX ?? 60),
  /** Wie lange ein geöffneter Snap angesehen wird (Sekunden). */
  snapViewSec: Number(process.env.SNAPER_SNAP_VIEW ?? 4),
};
