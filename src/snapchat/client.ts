import type { Locator, Page } from "playwright-core";
import { config } from "../config.js";
import { inspect } from "../inspect.js";
import { ME, type ChatMessage } from "../memory/chatStore.js";
import { humanClick } from "../human/mouse.js";
import { betweenBurstsDelay, between, sessionMood, sleep, splitIntoBursts } from "../human/timing.js";
import { typeLikeHuman } from "../human/typing.js";
import type { MediaBlob } from "../media/media.js";
import { find, findOrThrow, statusText, waitFind } from "./selectors.js";

export interface ClientOptions {
  /** Grundtempo dieser Sitzung (0.7–1.3). Default: zufällig pro Instanz. */
  mood?: number;
  /** Wahrscheinlichkeit pro Burst-Pause, dass daraus eine 10–60-s-Pause wird. */
  longPauseChance?: number;
}

export interface ChatListEntry {
  /** Chat-ID aus aria-labelledby="title-<ID>"; eindeutig, auch bei gleichen Anzeigenamen. */
  id?: string;
  name: string;
  /** Rohtext unter dem Namen, z. B. „Neuer Snap · 3 Min.“ */
  status: string;
  hasNewSnap: boolean;
  hasNewChat: boolean;
  /** „Empfangen“: Gegenüber hat zuletzt geschrieben, schon gelesen. */
  received: boolean;
  /** Zeitpunkt der letzten Aktivität laut Liste (<time datetime>), falls vorhanden. */
  at?: Date;
}

/** Platzhalter für Nachrichten ohne Text. Keine SNAP_MARKER-artigen Marker: sie stehen ja sichtbar im Verlauf. */
export const MEDIA = { audio: "[Sprachnachricht]", video: "[Video]", image: "[Bild]" };

const matchesAny = (s: string, res: RegExp[]) => res.some((r) => r.test(s));

/** Alles, was die Snapchat-Weboberfläche bedient. Keine Logik, nur Bedienung. */
export class SnapchatClient {
  readonly mood: number;
  readonly longPauseChance: number;
  constructor(readonly page: Page, opts: ClientOptions = {}) {
    this.mood = opts.mood ?? sessionMood();
    this.longPauseChance = opts.longPauseChance ?? 0.06;
  }

  /** Wartet, bis die Chatliste da ist (= eingeloggt und geladen). */
  async ready(timeoutMs = 30_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (await find(this.page, "chatListItem")) return;
      await sleep(500);
    }
    throw new Error("Chatliste nicht gefunden – eingeloggt? Sonst `npm run inspect`.");
  }

  /** Zeilen + Chat-ID je Listeneintrag, in Listenreihenfolge. */
  private async rows(): Promise<{ items: Locator; rows: { id?: string; lines: string[]; at?: string }[] }> {
    const items = await findOrThrow(this.page, "chatListItem");
    const rows = await items.evaluateAll((els) =>
      els.map((el) => {
        const refs = el.querySelector('[aria-labelledby^="title-"]')?.getAttribute("aria-labelledby")?.split(" ") ?? [];
        let lines = (el as HTMLElement).innerText.split("\n").map((l) => l.trim()).filter(Boolean);
        // Schmales Fenster: Snapchat zeigt nur Avatare, innerText ist leer. Name/Status stehen weiter unsichtbar in title-/status-<ID>.
        if (!lines.length) lines = refs.filter((r) => /^(title|status)-/.test(r)).map((r) => document.getElementById(r)?.textContent?.trim() ?? "").filter(Boolean);
        return { id: refs[0]?.slice(6) || undefined, lines, at: el.querySelector("time[datetime]")?.getAttribute("datetime") ?? undefined };
      }),
    );
    return { items, rows };
  }

  async listChats(): Promise<ChatListEntry[]> {
    return (await this.rows()).rows
      .filter((r) => r.lines.length > 0)
      .map(({ id, at, lines: [name, ...rest] }) => {
        const status = rest.join(" · ");
        return {
          id,
          name,
          status,
          hasNewSnap: matchesAny(status, statusText.newSnap),
          hasNewChat: matchesAny(status, statusText.newChat),
          received: matchesAny(status, statusText.received),
          at: at ? new Date(at) : undefined,
        };
      });
  }

  /**
   * Wartet, bis sich die Chatliste ändert, oder bis `timeoutMs` um ist. true = es hat sich etwas geändert.
   * Snapchat schiebt Neues über die eigene Verbindung ins DOM; wir hören nur zu und fragen nichts nach.
   */
  async waitForListChange(timeoutMs: number): Promise<boolean> {
    const item = await find(this.page, "chatListItem");
    if (!item) return sleep(timeoutMs).then(() => false);
    return item.first().evaluate(
      (el, ms) =>
        new Promise<boolean>((done) => {
          // Elternknoten mit beobachten: falls Snapchat die ganze Liste neu rendert
          const list = el.closest('[role="list"]') ?? el.parentElement ?? document.body;
          const root = list.parentElement ?? list;
          const timer = setTimeout(() => (obs.disconnect(), done(false)), ms);
          // 1 s nachwarten, damit das Rendern fertig ist, bevor wir lesen
          const obs = new MutationObserver(() => (obs.disconnect(), clearTimeout(timer), setTimeout(() => done(true), 1000)));
          obs.observe(root, { childList: true, subtree: true, characterData: true });
        }),
      timeoutMs,
    );
  }

  /** `chat` = Chat-ID oder exakter Anzeigename (hasText träfe für „Max“ auch „Maxi“). */
  private async chatItem(chat: string): Promise<Locator> {
    const { items, rows } = await this.rows();
    let i = rows.findIndex((r) => r.id === chat);
    if (i < 0) i = rows.findIndex((r) => r.lines[0] === chat);
    if (i < 0) throw new Error(`Chat „${chat}“ nicht in der Liste.`);
    return items.nth(i);
  }

  /** Öffnet den Chat (Textansicht). */
  async openChat(name: string): Promise<void> {
    const item = await this.chatItem(name);
    // Schon offen? Ein Klick würde ihn schließen, die Kamera blitzt auf → nicht klicken.
    if (await this.isOpen(item)) return this.ensurePresent();
    await humanClick(this.page, item, Math.random, this.mood);
    // Auf das Laden warten statt nachzuklicken: ein zweiter Klick auf einen ladenden Chat schließt ihn wieder.
    if (!(await waitFind(this.page, "messageInput"))) {
      // Nichts erschienen: Der Chat war wohl schon offen und der Klick hat ihn geschlossen → einmal wieder öffnen.
      await humanClick(this.page, item, Math.random, this.mood);
      if (!(await waitFind(this.page, "messageInput"))) await findOrThrow(this.page, "messageInput");
    }
    await this.ensurePresent();
  }

  /** „Du bist nicht mehr anwesend.“ wegklicken – sonst ist der Verlauf unsichtbar und liest sich leer. */
  private async ensurePresent(): Promise<void> {
    const notice = await find(this.page, "absentNotice");
    if (!notice) return;
    await humanClick(this.page, notice.last(), Math.random, this.mood);
    for (let i = 0; i < 25 && (await find(this.page, "absentNotice")); i++) await sleep(200);
    if (await find(this.page, "absentNotice")) throw new Error("„Nicht mehr anwesend“ ließ sich nicht wegklicken.");
  }

  /** Verlässt den Chat wie ein Mensch: kurz verweilen, dann auf den Eintrag klicken (schließt ihn in Snapchat Web). */
  async closeChat(name: string): Promise<void> {
    const item = await this.chatItem(name);
    if (!(await this.isOpen(item))) return;
    await sleep(between(Math.random, 1500, 5000) * this.mood);
    await humanClick(this.page, item, Math.random, this.mood);
  }

  /** Offen = Chat-ID des Eintrags (aria-labelledby="title-<ID>") steht in der URL und das Eingabefeld ist da. */
  private async isOpen(item: Locator): Promise<boolean> {
    const id = await item.evaluate((el) => el.querySelector('[aria-labelledby^="title-"]')?.getAttribute("aria-labelledby")?.split(" ")[0].slice(6));
    return !!id && this.page.url().includes(id) && !!(await find(this.page, "messageInput"));
  }

  /**
   * Sieht sich den nächsten ungesehenen Snap im OFFENEN Chat an und schließt ihn wieder (Escape).
   * In Snapchat Web öffnet ein Klick auf die Zeile nur den Chat; der Snap steht dort als „Klicke zum Ansehen“.
   * false = kein ungesehener Snap da.
   */
  async viewSnap(): Promise<false | { blob?: MediaBlob }> {
    const tile = await find(this.page, "snapTile");
    if (!tile) return false;
    await humanClick(this.page, tile.first(), Math.random, this.mood);
    if (!(await waitFind(this.page, "snapViewer", 8000))) {
      // Abbild der Seite ohne Bildschirmfoto, damit wir den Selektor an die echte Seite anpassen können.
      const dir = await inspect(this.page, { screenshot: false, quiet: true }).catch(() => "");
      throw new Error(`Snap hat sich nicht geöffnet${dir ? ` (Seitenabbild: ${dir})` : ""}.`);
    }
    // Inhalt sichern, solange der Snap offen ist: direkt aus der Seite, kein Bildschirmfoto.
    const viewer = (await find(this.page, "snapViewer"))!.first();
    const el = await waitFind(viewer, "snapMedia", 3000);
    const src = el ? await mediaSrc(el.first()) : undefined;
    const kind = el && (await el.first().evaluate((e) => e.tagName)) === "VIDEO" ? "video" : "image";
    const blob = src ? await this.fetchMedia(kind, src).catch(() => undefined) : undefined;
    await sleep((config.snapViewSec * 1000 + between(Math.random, 0, 2500)) * this.mood);
    await this.page.keyboard.press("Escape");
    // Warten, bis der Betrachter weg ist – sonst tippt man ins „Auf Snap antworten“-Feld.
    for (let i = 0; i < 25 && (await find(this.page, "snapViewer")); i++) await sleep(200);
    await sleep(between(Math.random, 500, 1200));
    return { blob };
  }

  /**
   * Lädt ein Medium so, wie die Seite es selbst geladen hat (blob:/https: im Seitenkontext).
   * Kein Bildschirmfoto, keine Bedienung – für Snapchat nicht von eigenem Laden zu unterscheiden.
   */
  async fetchMedia(kind: MediaBlob["kind"], src: string): Promise<MediaBlob> {
    const { type, b64 } = await this.page.evaluate(async (url) => {
      const blob = await (await fetch(url)).blob();
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { type: blob.type, b64: btoa(bin) };
    }, src);
    if (!b64) throw new Error(`Medium leer: ${src.slice(0, 60)}`);
    return { kind, type, data: Buffer.from(b64, "base64") };
  }

  /** Liest die sichtbaren Textnachrichten des offenen Chats (älteste zuerst). */
  async readMessages(): Promise<ChatMessage[]> {
    await this.ensurePresent();
    const convo = (await findOrThrow(this.page, "conversation")).first();
    const groups = await findOrThrow(convo, "messageGroup");
    const out: ChatMessage[] = [];
    let from = "";
    for (const group of await groups.all()) {
      const senderLoc = await find(group, "messageSender");
      const sender = senderLoc ? (await senderLoc.first().innerText()).trim().split("\n")[0].trim() : "";
      // Ohne Kopfzeile gehört die Gruppe zum vorherigen Absender.
      if (sender) from = matchesAny(sender, statusText.me) ? ME : sender;
      const items = (await find(group, "messageItem"))?.all() ?? [group];
      for (const item of await items) {
        const texts = (await (await find(item, "messageText"))?.allInnerTexts()) ?? [];
        const msgs = texts.map((t) => t.trim()).filter((t) => t && t !== sender);
        if (!msgs.length) {
          // Snaps („Klicke zum Ansehen“, „Geöffnet“) nicht: neue zählt viewSnap, alte stehen schon im Verlauf.
          for (const kind of ["audio", "video", "image"] as const) {
            const el = await find(item, kind === "audio" ? "mediaAudio" : kind === "video" ? "mediaVideo" : "mediaImage");
            if (!el) continue;
            const src = await mediaSrc(el.first());
            out.push({ from, text: MEDIA[kind], media: { kind, src } });
            break;
          }
          continue;
        }
        for (const text of msgs) out.push({ from, text });
      }
    }
    return out;
  }

  /** Schickt eine einzelne Nachricht und prüft, dass sie wirklich raus ist. */
  async sendMessage(text: string): Promise<void> {
    // Abwesend: Verlauf unsichtbar → die Erfolgskontrolle unten fände die eigene Nachricht nie.
    await this.ensurePresent();
    const failedBefore = await this.failedCount();
    // Nur das sichtbare Feld: Nach einem Snap hängt das „Auf Snap antworten“-Feld evtl. noch unsichtbar im DOM.
    const input = (await findOrThrow(this.page, "messageInput")).filter({ visible: true }).last();
    await typeLikeHuman(this.page, input, text, Math.random, this.mood);
    // Kam beim Tippen etwas nicht im Feld an (Fokus noch woanders), keine halben Sätze senden: leeren, neu tippen.
    const want = text.replace(/\s+/g, " ").trim();
    const typed = async () => (await input.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
    const clear = async () => {
      await this.page.keyboard.press(process.platform === "darwin" ? "Meta+A" : "Control+A");
      await this.page.keyboard.press("Backspace");
    };
    if ((await typed()) !== want) {
      await input.click();
      await clear();
      await typeLikeHuman(this.page, input, text, Math.random, this.mood);
      if ((await typed()) !== want) {
        await clear();
        throw new Error(`Text kam nicht vollständig im Eingabefeld an – nicht gesendet.`);
      }
    }
    await sleep(between(Math.random, 200, 700) * this.mood);
    await this.page.keyboard.press("Enter");

    // Erfolgskontrolle: Feld wieder leer und Text taucht im Verlauf auf.
    const firstLine = text.split("\n")[0].slice(0, 40);
    const convo = (await findOrThrow(this.page, "conversation")).first();
    try {
      await convo.getByText(firstLine, { exact: false }).last().waitFor({ timeout: 8000 });
    } catch {
      const left = (await input.innerText().catch(() => "")).trim();
      const dir = await inspect(this.page, { screenshot: false, quiet: true }).catch(() => "");
      throw new Error(
        `${left ? "Nachricht steht noch im Eingabefeld – nicht gesendet" : "Nachricht nicht im Verlauf gefunden"}${dir ? ` (Seitenabbild: ${dir})` : ""}.`,
      );
    }
    // Steht sofort im Verlauf, schlägt aber evtl. erst danach fehl („Senden fehlgeschlagen“).
    for (let i = 0; i < 8; i++) {
      if ((await this.failedCount()) > failedBefore) throw new Error("Snapchat meldet: Senden fehlgeschlagen.");
      await sleep(250);
    }
  }

  private async failedCount(): Promise<number> {
    return (await (await find(this.page, "sendFailed"))?.count()) ?? 0;
  }

  /** Schickt eine Antwort; Leerzeilen trennen sie in mehrere Nachrichten. */
  async sendReply(reply: string): Promise<void> {
    const bursts = splitIntoBursts(reply);
    for (let i = 0; i < bursts.length; i++) {
      if (i > 0) await sleep(betweenBurstsDelay(Math.random, this.longPauseChance, this.mood));
      await this.sendMessage(bursts[i]);
    }
  }
}

/** Quelle eines <img>/<video>/<audio> (auch über <source>). */
const mediaSrc = (el: Locator) =>
  el.evaluate((e) => {
    const m = e as HTMLMediaElement & HTMLImageElement;
    return m.currentSrc || m.src || e.querySelector("source")?.getAttribute("src") || undefined;
  }).catch(() => undefined);
