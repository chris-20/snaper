import { appendFileSync } from "node:fs";
import { ConversationEngine } from "./conversation/engine.js";
import { followUpDue, isAvailable, planReply } from "./conversation/schedule.js";
import type { StateStore } from "./conversation/state.js";
import type { HookBus } from "./hooks/bus.js";
import { betweenBurstsDelay, between, readingDelay, sleep, thinkingDelay } from "./human/timing.js";
import { processMedia } from "./media/media.js";
import { fmt, ME, newMessages, SNAP_MARKER, type ChatMessage, type ChatStore } from "./memory/chatStore.js";
import { isIgnored, loadSettings, type Settings } from "./settings.js";
import type { SnapchatClient } from "./snapchat/client.js";

const FOLLOW_UP = "nachhaken";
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
  /** Chat → zuletzt geprüfter „Empfangen“-Zeitstempel, damit ein unlesbarer Inhalt nicht endlos neu geöffnet wird. */
  private checkedReceived = new Map<string, string>();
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
      if (!(c.hasNewSnap || c.hasNewChat || c.received) || isIgnored(this.settings, c.name)) continue;
      const isNew = c.hasNewSnap || c.hasNewChat;
      // Bei „Empfangen“ nur Chats, mit denen wir schon geschrieben haben – keinen neuen Schlüssel vergeben.
      const key = isNew ? this.state.chatKey(c.id, c.name) : this.state.knownKey(c.id);
      if (!key || this.state.isQueued(key)) continue;
      const chat = this.store.load(key);
      if (chat.status.paused) continue;
      // „Empfangen“ zählt nur, wenn bei uns zuletzt WIR geschrieben haben und die Liste etwas Neueres zeigt –
      // dann fehlt uns eine Antwort (z. B. Bot wurde mitten im Chat beendet). Jeden Stand nur einmal prüfen.
      if (!isNew) {
        const last = chat.history.at(-1);
        const seen = c.at?.toISOString() ?? "";
        if (!c.at || last?.from !== ME || (last.at && c.at <= last.at) || this.checkedReceived.get(key) === seen) continue;
        this.checkedReceived.set(key, seen);
      }
      const plan = planReply(
        { now, noticedAt: now, lastOutAt: this.state.lastOut(key), firstContact: chat.history.length === 0 },
        this.settings,
      );
      this.state.enqueue(key, plan.dueAt, now, plan.why);
      log(`📥 ${key}: ${c.hasNewSnap ? "Snap" : "Chat"} → schau rein um ${t(plan.dueAt)} (${plan.why})`);
    }
    this.planFollowUps(now);
  }

  /**
   * Funkstille: Wir haben zuletzt geschrieben, seit 20–44 Std. kam nichts → einmal nachhaken (Claude darf auch „wait“ sagen).
   * Nur bei echten Gesprächen (mind. 3 Nachrichten vom Gegenüber) und nur einmal pro Funkstille.
   */
  private planFollowUps(now: Date): void {
    if (!isAvailable(now, this.settings)) return;
    for (const key of this.state.knownChats()) {
      if (isIgnored(this.settings, key) || this.state.isQueued(key)) continue;
      const chat = this.store.load(key);
      const last = chat.history.at(-1);
      if (chat.status.paused || last?.from !== ME || !last.at) continue;
      const inbound = chat.history.filter((m) => m.from !== ME);
      if (inbound.length < 3) continue;
      const lastIn = inbound.at(-1)?.at;
      if (chat.status.followedUp && (!lastIn || chat.status.followedUp >= fmt(lastIn))) continue;
      if (now < followUpDue(last.at, this.settings)) continue;
      this.state.enqueue(key, now, now, FOLLOW_UP);
      log(`🔁 ${key}: seit ${Math.round((now.getTime() - last.at.getTime()) / 3_600_000)} Std. still → einmal nachhaken`);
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

    await this.sc.openChat(ref);
    try {
      // Snaps stehen im Chat als „Klicke zum Ansehen“ – nacheinander ansehen, wie am Handy.
      for (let i = 0; i < 5; i++) {
        const snap = await this.sc.viewSnap();
        if (!snap) break;
        log(`📸 ${name}: Snap angesehen${snap.blob ? "" : " (Inhalt nicht greifbar)"}`);
        await this.hooks.emit("snap:viewed", name);
        fresh.push({ from: entry?.name ?? name, text: SNAP_MARKER, media: snap.blob && { kind: snap.blob.kind, blob: snap.blob } });
      }
      // Live = Gegenüber hat kurz nach unserer letzten Nachricht geantwortet (wie in planReply).
      const last = this.state.lastOut(name);
      const live = !!last && Date.now() - last.getTime() < this.settings.liveWindowMin * 60_000;
      const followUp = this.state.queued().find((q) => q.chat === name)?.why === FOLLOW_UP;
      const quietH = (Date.now() - (this.store.load(name).history.at(-1)?.at?.getTime() ?? Date.now())) / 3_600_000;
      let sent = await this.answer(name, fresh, followUp ? quietH : undefined);
      // Beim schnellen Hin und Her bleibt man im Chat – aber nicht ewig: nach jeder Antwort kann man auch rausgehen.
      while (live && sent && Math.random() >= this.settings.liveLeaveChance && (await this.waitInChat(name))) sent = await this.answer(name, []);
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

  /** Bilder ansehen, Videos als Standbilder, Sprache lokal transkribieren – damit Claude darauf eingehen kann. */
  private async loadMedia(name: string, fresh: ChatMessage[]): Promise<void> {
    for (const m of fresh) {
      if (!m.media || m.from === ME) continue;
      try {
        m.media.blob ??= m.media.src ? await this.sc.fetchMedia(m.media.kind, m.media.src) : undefined;
        if (!m.media.blob) continue;
        m.media.result = await processMedia(m.media.blob);
        const r = m.media.result;
        log(`   ${m.media.kind === "audio" ? "🎧" : "🖼"} ${name}: ${m.text}${r.images.length ? ` – ${r.images.length} Bild(er)` : ""}${r.transcript ? ` – „${r.transcript}“` : ""}`);
      } catch (e) {
        log(`⚠️ ${name}: ${m.text} nicht lesbar: ${(e as Error).message}`);
      }
    }
  }

  /** Liest den offenen Chat und antwortet auf Neues. true = es wurde gesendet. */
  private async answer(name: string, fresh: ChatMessage[], followUpHours?: number): Promise<boolean> {
    const visible = await this.sc.readMessages();
    fresh.unshift(...newMessages(this.store.load(name).history, visible));
    if (!fresh.length && !followUpHours) return false;
    // Hat die Person inzwischen doch geschrieben, ist es kein Nachhaken mehr, sondern eine normale Antwort.
    if (fresh.length) followUpHours = undefined;
    await this.loadMedia(name, fresh);

    await sleep(readingDelay(fresh.map((m) => m.text).join(" "), Math.random, this.sc.mood));

    const asked = Date.now();
    const out = await this.engine.handle(
      name,
      fresh,
      async (messages) => {
        // Die Zeit, die Claude gebraucht hat, war schon „Überlegen“ – nur den Rest warten.
        await sleep(Math.max(0, thinkingDelay(messages.join(" "), Math.random, this.sc.mood) - (Date.now() - asked)));
        for (let i = 0; i < messages.length; i++) {
          if (i > 0) await sleep(betweenBurstsDelay(Math.random, this.sc.longPauseChance, this.sc.mood));
          if (this.settings.dryRun) log(`   (dry-run) würde senden: ${messages[i]}`);
          else await this.sc.sendMessage(messages[i]);
        }
      },
      { record: !this.settings.dryRun, followUpHours },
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
