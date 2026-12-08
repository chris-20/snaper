import type { Locator, Page } from "playwright-core";
import { config } from "../config.js";
import { ME, type ChatMessage } from "../memory/chatStore.js";
import { humanClick } from "../human/mouse.js";
import { betweenBurstsDelay, between, sessionMood, sleep, splitIntoBursts } from "../human/timing.js";
import { typeLikeHuman } from "../human/typing.js";
import { find, findOrThrow, statusText } from "./selectors.js";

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
}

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
  private async rows(): Promise<{ items: Locator; rows: { id?: string; lines: string[] }[] }> {
    const items = await findOrThrow(this.page, "chatListItem");
    const rows = await items.evaluateAll((els) =>
      els.map((el) => {
        const refs = el.querySelector('[aria-labelledby^="title-"]')?.getAttribute("aria-labelledby")?.split(" ") ?? [];
        let lines = (el as HTMLElement).innerText.split("\n").map((l) => l.trim()).filter(Boolean);
        // Schmales Fenster: Snapchat zeigt nur Avatare, innerText ist leer. Name/Status stehen weiter unsichtbar in title-/status-<ID>.
        if (!lines.length) lines = refs.filter((r) => /^(title|status)-/.test(r)).map((r) => document.getElementById(r)?.textContent?.trim() ?? "").filter(Boolean);
        return { id: refs[0]?.slice(6) || undefined, lines };
      }),
    );
    return { items, rows };
  }

  async listChats(): Promise<ChatListEntry[]> {
    return (await this.rows()).rows
      .filter((r) => r.lines.length > 0)
      .map(({ id, lines: [name, ...rest] }) => {
        const status = rest.join(" · ");
        return {
          id,
          name,
          status,
          hasNewSnap: matchesAny(status, statusText.newSnap),
          hasNewChat: matchesAny(status, statusText.newChat),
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
    if (await this.isOpen(item)) return;
    await humanClick(this.page, item, Math.random, this.mood);
    await findOrThrow(this.page, "messageInput").catch(async () => {
      await sleep(1500);
      if (await find(this.page, "messageInput")) return;
      // Klick auf den bereits offenen Chat schließt ihn in Snapchat Web → noch einmal öffnen.
      await humanClick(this.page, item, Math.random, this.mood);
      await sleep(1000);
      await findOrThrow(this.page, "messageInput");
    });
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
   * Öffnet einen neuen Snap über die Chatliste, schaut ihn kurz an und schließt ihn.
   * (In Snapchat Web öffnet ein Klick auf „Neuer Snap“ direkt den Snap.)
   */
  async viewSnap(name: string): Promise<void> {
    const item = await this.chatItem(name);
    await humanClick(this.page, item, Math.random, this.mood);
    await sleep(1000);
    const viewer = await find(this.page, "snapViewer");
    if (!viewer) throw new Error(`Snap von „${name}“ hat sich nicht geöffnet.`);
    await sleep(config.snapViewSec * 1000 + between(Math.random, 0, 2500));
    await this.page.keyboard.press("Escape");
    await sleep(800);
  }

  /** Liest die sichtbaren Textnachrichten des offenen Chats (älteste zuerst). */
  async readMessages(): Promise<ChatMessage[]> {
    const convo = (await findOrThrow(this.page, "conversation")).first();
    const groups = await findOrThrow(convo, "messageGroup");
    const out: ChatMessage[] = [];
    let from = "";
    for (const group of await groups.all()) {
      const senderLoc = await find(group, "messageSender");
      const sender = senderLoc ? (await senderLoc.first().innerText()).trim().split("\n")[0].trim() : "";
      const textLoc = await find(group, "messageText");
      if (!textLoc) continue;
      // Ohne Kopfzeile gehört die Gruppe zum vorherigen Absender.
      if (sender) from = matchesAny(sender, statusText.me) ? ME : sender;
      for (const t of await textLoc.allInnerTexts()) {
        const text = t.trim();
        if (text && text !== sender) out.push({ from, text });
      }
    }
    return out;
  }

  /** Schickt eine einzelne Nachricht und prüft, dass sie wirklich raus ist. */
  async sendMessage(text: string): Promise<void> {
    const input = (await findOrThrow(this.page, "messageInput")).first();
    await typeLikeHuman(this.page, input, text, Math.random, this.mood);
    await sleep(between(Math.random, 200, 700) * this.mood);
    await this.page.keyboard.press("Enter");

    // Erfolgskontrolle: Feld wieder leer und Text taucht im Verlauf auf.
    const firstLine = text.split("\n")[0].slice(0, 40);
    const convo = (await findOrThrow(this.page, "conversation")).first();
    try {
      await convo.getByText(firstLine, { exact: false }).last().waitFor({ timeout: 8000 });
    } catch {
      const left = (await input.innerText().catch(() => "")).trim();
      throw new Error(
        left ? `Nachricht steht noch im Eingabefeld – nicht gesendet.` : `Nachricht nicht im Verlauf gefunden.`,
      );
    }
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
