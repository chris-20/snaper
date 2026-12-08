import { appendFileSync } from "node:fs";
import { ConversationEngine } from "./conversation/engine.js";
import { planReply } from "./conversation/schedule.js";
import type { StateStore } from "./conversation/state.js";
import type { HookBus } from "./hooks/bus.js";
import { betweenBurstsDelay, between, readingDelay, sleep, thinkingDelay } from "./human/timing.js";
import { newMessages, SNAP_MARKER, type ChatMessage, type ChatStore } from "./memory/chatStore.js";
import { isIgnored, loadSettings, type Settings } from "./settings.js";
import type { SnapchatClient } from "./snapchat/client.js";

const t = (d: Date) => d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
/** Neben state.json des laufenden Bots (Tests schreiben so nicht ins echte Log). */
let logFile: string | undefined;
/** Konsole + bot.log, damit das Dashboard mitlesen kann. */
const log = (...a: unknown[]) => {
  console.log(t(new Date()), ...a);
  if (logFile) appendFileSync(logFile, `${new Date().toISOString()} ${a.join(" ")}\n`);
};

/**
 * Snapchat-Bot: bemerkt neue Snaps/Chats, plant eine realistische Antwortzeit,
 * und erst wenn die Zeit da ist, wird der Chat geöffnet (= „gelesen“) und
 * beantwortet. So steht nicht sofort „Geöffnet“, wenn man gar nicht am Handy war.
 */
export class SnapBot {
  constructor(
    private sc: SnapchatClient,
    private store: ChatStore,
    private state: StateStore,
    private engine: ConversationEngine,
    private hooks: HookBus,
    private settings: Settings,
  ) {
    logFile = state.logFile;
  }

  /** Neue Aktivität bemerken und Antwortzeit planen. Öffnet nichts. */
  async scan(): Promise<void> {
    const now = new Date();
    for (const c of await this.sc.listChats()) {
      if (!(c.hasNewSnap || c.hasNewChat) || isIgnored(this.settings, c.name)) continue;
      const key = this.state.chatKey(c.id, c.name);
      if (this.state.isQueued(key)) continue;
      const chat = this.store.load(key);
      if (chat.status.paused) continue;
      const plan = planReply(
        { now, noticedAt: now, lastOutAt: this.state.lastOut(key), firstContact: chat.history.length === 0 },
        this.settings,
      );
      this.state.enqueue(key, plan.dueAt, now, plan.why);
      log(`📥 ${key}: ${c.hasNewSnap ? "Snap" : "Chat"} → schau rein um ${t(plan.dueAt)} (${plan.why})`);
    }
  }

  /** Fällige Chats öffnen, lesen, beantworten. */
  async processDue(): Promise<void> {
    for (const name of this.state.due()) {
      // Erst nachträglich auf die Ignorierliste gesetzt: nur austragen, nicht öffnen.
      if (isIgnored(this.settings, name)) {
        this.state.dequeue(name);
        log(`🚫 ${name}: ignoriert`);
        continue;
      }
      try {
        await this.handle(name);
        this.state.dequeue(name);
      } catch (e) {
        // Chat ist schon geöffnet (= gelesen), hasNewChat also weg: selbst neu einplanen, sonst bleibt die Nachricht unbeantwortet.
        const retry = new Date(Date.now() + between(Math.random, 2, 5) * 60_000);
        this.state.enqueue(name, retry, new Date(), "neuer Versuch nach Fehler");
        log(`⚠️ ${name}: ${(e as Error).message} → neuer Versuch um ${t(retry)}`);
      }
      await sleep(between(Math.random, 2000, 6000));
    }
  }

  /** `name` = Chat-Schlüssel aus scan (Anzeigename, bei Doppelten „Name (2)“). */
  async handle(name: string): Promise<void> {
    this.state.beat(`bei ${name}`, 10 * 60_000);
    const entry = (await this.sc.listChats()).find((c) => this.state.chatKey(c.id, c.name) === name);
    // Über die ID bedienen, damit bei gleichen Anzeigenamen der richtige Chat aufgeht.
    const ref = entry?.id ?? name;
    const fresh: ChatMessage[] = [];

    if (entry?.hasNewSnap) {
      log(`📸 ${name}: Snap ansehen`);
      await this.sc.viewSnap(ref);
      await this.hooks.emit("snap:viewed", name);
      fresh.push({ from: entry.name, text: SNAP_MARKER });
      await sleep(between(Math.random, 800, 2500));
    }

    await this.sc.openChat(ref);
    try {
      // Live = Gegenüber hat kurz nach unserer letzten Nachricht geantwortet (wie in planReply).
      const last = this.state.lastOut(name);
      const live = !!last && Date.now() - last.getTime() < this.settings.liveWindowMin * 60_000;
      let sent = await this.answer(name, fresh);
      // Beim schnellen Hin und Her bleibt man im Chat; kommt eine Weile nichts, geht man raus.
      while (live && sent && (await this.waitInChat(name))) sent = await this.answer(name, []);
    } finally {
      // Wie ein Mensch: nach dem Lesen/Schreiben raus aus dem Chat, statt stundenlang drin zu „sitzen“.
      await this.sc.closeChat(ref).catch((e) => log(`⚠️ Chat ${name} nicht geschlossen: ${(e as Error).message}`));
    }
  }

  /** Bleibt im offenen Chat, bis eine neue Nachricht kommt (true) oder die Geduld vorbei ist (false). */
  private async waitInChat(name: string): Promise<boolean> {
    const until = Date.now() + between(Math.random, this.settings.liveStayMinSec, this.settings.liveStayMaxSec) * 1000 * this.sc.mood;
    while (Date.now() < until) {
      this.state.beat(`wartet im Chat ${name} auf Antwort`, 10 * 60_000);
      await sleep(between(Math.random, 2000, 5000));
      if (newMessages(this.store.load(name).history, await this.sc.readMessages()).length) return true;
    }
    return false;
  }

  /** Liest den offenen Chat und antwortet auf Neues. true = es wurde gesendet. */
  private async answer(name: string, fresh: ChatMessage[]): Promise<boolean> {
    const visible = await this.sc.readMessages();
    fresh.unshift(...newMessages(this.store.load(name).history, visible));
    if (!fresh.length) return false;

    await sleep(readingDelay(fresh.map((m) => m.text).join(" "), Math.random, this.sc.mood));

    const out = await this.engine.handle(
      name,
      fresh,
      async (messages) => {
        await sleep(thinkingDelay(messages.join(" "), Math.random, this.sc.mood));
        for (let i = 0; i < messages.length; i++) {
          if (i > 0) await sleep(betweenBurstsDelay(Math.random, this.sc.longPauseChance, this.sc.mood));
          if (this.settings.dryRun) log(`   (dry-run) würde senden: ${messages[i]}`);
          else await this.sc.sendMessage(messages[i]);
        }
      },
      { record: !this.settings.dryRun },
    );

    if (out.status === "sent" && !this.settings.dryRun) this.state.markSent(name);
    const label = { sent: this.settings.dryRun ? "🧪 dry-run, nicht gesendet" : "✅ gesendet", wait: "⏸ keine Antwort nötig", handoff: "🙋 an dich übergeben", paused: "⏸ pausiert", "nothing-new": "·", error: "⚠️" }[out.status];
    log(`${label} ${name}${out.messages.length ? ": " + out.messages.join(" | ") : ""}${out.reason ? ` (${out.reason})` : ""}`);
    return out.status === "sent" && !this.settings.dryRun;
  }

  async watch(): Promise<never> {
    log(`👀 Watch-Modus (${this.settings.responder}${this.settings.dryRun ? ", dry-run" : ""}) – Strg+C beendet`);
    for (const q of this.state.queued()) log(`   geplant: ${q.chat} um ${t(new Date(q.dueAt))}`);
    for (let fails = 0; ; ) {
      // Ohne Fehler: aufwachen bei Änderung der Chatliste, beim nächsten fälligen Chat oder spätestens nach dem Sicherheitsnetz.
      let wait = 60_000;
      try {
        Object.assign(this.settings, loadSettings()); // Änderungen aus dem Dashboard ohne Neustart
        this.state.beat("prüft Chats", 10 * 60_000);
        await this.scan();
        await this.processDue();
        fails = 0;
        const nextDue = Math.min(...this.state.queued().map((q) => new Date(q.dueAt).getTime()));
        const fallback = between(Math.random, this.settings.pollMinSec, this.settings.pollMaxSec) * 1000;
        wait = Math.max(1000, Math.min(fallback, nextDue - Date.now()));
        this.state.beat("wartet auf neue Nachrichten", wait);
      } catch (e) {
        log(`⚠️ ${(e as Error).message}`);
        // Chrome weg oder Seite hängt dauerhaft: raus, der Aufrufer verbindet neu und lädt die Seite.
        if (this.sc.page.isClosed() || !this.sc.page.context().browser()?.isConnected() || ++fails >= 3) throw e;
      }
      // … oder wenn du im Dashboard die Antwortzeit änderst (state.json).
      await Promise.race([this.sc.waitForListChange(wait).catch(() => sleep(wait)), this.state.changed(wait).catch(() => false)]);
    }
  }
}
