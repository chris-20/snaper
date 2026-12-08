import type { HookBus } from "../hooks/bus.js";
import { fmt, ME, type ChatMessage, type ChatStore } from "../memory/chatStore.js";
import { addLesson } from "../memory/lessons.js";
import type { Responder } from "../reply/responder.js";
import type { Settings } from "../settings.js";
import { maxAllowedPhase, nextStatus, PHASES, violates, type Decision } from "./phases.js";

export interface EngineDeps {
  store: ChatStore;
  responder: Responder;
  hooks: HookBus;
  settings: Settings;
  now?: () => Date;
  /** Datei für übergeordnete Lehren; ohne = nicht speichern. */
  lessonsFile?: string;
}

export interface Outcome {
  status: "sent" | "wait" | "handoff" | "paused" | "nothing-new" | "error";
  messages: string[];
  decision?: Decision;
  reason?: string;
}

/**
 * Das Gehirn, unabhängig von Snapchat: neue Nachrichten rein → Entscheidung
 * (mit harten Phasen-Regeln und Hooks) → Nachrichten über `send` raus.
 * Der Bot nutzt es mit Snapchat Web, der Simulator mit dem Terminal.
 */
export class ConversationEngine {
  private now: () => Date;

  constructor(private d: EngineDeps) {
    this.now = d.now ?? (() => new Date());
  }

  async handle(
    name: string,
    fresh: ChatMessage[],
    send: (messages: string[]) => Promise<void>,
    opts: { record?: boolean; followUpHours?: number } = {},
  ): Promise<Outcome> {
    if (!fresh.length && !opts.followUpHours) return { status: "nothing-new", messages: [] };
    // Bei Fehler (Claude-Timeout, Senden schlägt fehl) Datei zurücksetzen, sonst gilt die Nachricht beim nächsten Versuch als schon bekannt.
    const before = this.d.store.load(name);
    try {
      return await this.process(name, fresh, send, opts.record ?? true, opts.followUpHours);
    } catch (e) {
      this.d.store.save(before);
      throw e;
    }
  }

  private async process(name: string, fresh: ChatMessage[], send: (messages: string[]) => Promise<void>, record: boolean, followUpHours?: number): Promise<Outcome> {
    const { store, hooks, settings } = this.d;

    const now = this.now();
    store.append(name, fresh.map((m) => ({ ...m, at: m.at ?? now })));
    await hooks.emit("message:received", name, { messages: fresh });

    const chat = store.load(name);
    if (chat.status.paused) return { status: "paused", messages: [], reason: chat.status.pauseReason };

    const incoming = fresh.filter((m) => m.from !== ME);
    if (followUpHours) {
      // Nachhaken nur, solange wirklich wir zuletzt geschrieben haben; einmal pro Funkstille, egal wie Claude entscheidet.
      if (chat.history.at(-1)?.from !== ME) return { status: "nothing-new", messages: [] };
      store.updateStatus(name, { followedUp: fmt(now) });
    } else if (!incoming.length || fresh[fresh.length - 1].from === ME) return { status: "nothing-new", messages: [] };

    // ---- Entscheidung holen, Regeln prüfen (1 Korrekturversuch) ----
    const max = maxAllowedPhase(chat, settings, now);
    let decision = await this.d.responder.decide({ chat, incoming, maxPhase: max, now, followUpHours });
    let problem = violates(decision, max);
    if (problem) {
      decision = await this.d.responder.decide({ chat, incoming, maxPhase: max, now, followUpHours, correction: problem });
      problem = violates(decision, max);
      if (problem) decision = { ...decision, action: "wait", messages: [], proposedMeetup: false, phase: chat.status.phase };
    }

    // Konkreter Termin → du bestätigst selbst.
    if (decision.meetup && decision.action !== "handoff") {
      decision = { ...decision, action: "handoff", handoffReason: `Treffen bestätigen: ${decision.meetup}` };
    }

    // ---- Status + Notizen ----
    const before = chat.status.phase;
    const status = nextStatus(chat.status, decision, max, now);
    store.updateStatus(name, status);
    if (decision.notes) store.setNotes(name, decision.notes);
    if (decision.lernen && this.d.lessonsFile) addLesson(this.d.lessonsFile, name.replace(/ \(\d+\)$/, ""), decision.lernen, now);
    if (status.phase !== before) await hooks.emit("phase:changed", name, { from: before, to: status.phase, label: PHASES[status.phase] });

    const dHook = await hooks.emit("decision", name, { decision, messages: decision.messages });
    if (dHook.blocked) return { status: "wait", messages: [], decision, reason: dHook.blocked };
    let messages = dHook.messages ?? decision.messages;

    if (decision.action === "handoff") return this.handoff(name, decision.handoffReason ?? "unklar", messages, decision);
    if (decision.action === "wait" || !messages.length) return { status: "wait", messages: [], decision };

    // ---- Senden ----
    const pre = await hooks.emit("before:send", name, { messages });
    if (pre.blocked) return this.handoff(name, `Hook: ${pre.blocked}`, messages, decision);
    messages = pre.messages ?? messages;
    if (!messages.length) return { status: "wait", messages: [], decision };

    await send(messages);
    if (record) store.append(name, messages.map((text) => ({ from: ME, text, at: this.now() })));
    await hooks.emit("sent", name, { messages });
    return { status: "sent", messages, decision };
  }

  private async handoff(name: string, reason: string, suggestion: string[], decision: Decision): Promise<Outcome> {
    this.d.store.updateStatus(name, { paused: true, pauseReason: reason });
    await this.d.hooks.emit("handoff", name, { reason, messages: suggestion });
    return { status: "handoff", messages: suggestion, decision, reason };
  }
}
