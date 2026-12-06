import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Ereignisse, an die man sich hängen kann.
 *
 *  message:received  neue Nachricht(en) im Chat          data: { messages }
 *  decision          KI hat entschieden                   data: { decision }      → kann messages ersetzen / blocken
 *  before:send       gleich wird gesendet                 data: { messages }      → kann messages ersetzen / blocken
 *  sent              wurde gesendet                       data: { messages }
 *  snap:viewed       Snap angesehen                       data: {}
 *  phase:changed     Phase gewechselt                     data: { from, to }
 *  handoff           du musst übernehmen                  data: { reason, messages }
 */
export type HookEvent =
  | "message:received"
  | "decision"
  | "before:send"
  | "sent"
  | "snap:viewed"
  | "phase:changed"
  | "handoff";

export interface HookPayload {
  event: HookEvent;
  chat: string;
  [key: string]: unknown;
}

export interface HookResult {
  /** Grund, warum blockiert wird (dann passiert die Aktion nicht). */
  block?: string;
  /** Ersetzt die zu sendenden Nachrichten. */
  messages?: string[];
}

export type HookFn = (p: HookPayload) => HookResult | void | Promise<HookResult | void>;

export interface Outcome {
  blocked?: string;
  messages?: string[];
}

export class HookBus {
  private fns = new Map<HookEvent, HookFn[]>();

  on(event: HookEvent, fn: HookFn): this {
    this.fns.set(event, [...(this.fns.get(event) ?? []), fn]);
    return this;
  }

  /**
   * Führt alle Hooks für `event` nacheinander aus. Ersetzte `messages` werden an
   * den nächsten Hook weitergereicht. Der erste Block beendet die Kette.
   */
  async emit(event: HookEvent, chat: string, data: Record<string, unknown> = {}): Promise<Outcome> {
    const out: Outcome = {};
    let payload: HookPayload = { event, chat, ...data };
    for (const fn of this.fns.get(event) ?? []) {
      let r: HookResult | void;
      try {
        r = await fn(payload);
      } catch (e) {
        console.error(`⚠️ Hook (${event}) fehlgeschlagen: ${(e as Error).message}`);
        continue;
      }
      if (!r) continue;
      if (r.block) return { ...out, blocked: r.block };
      if (r.messages) {
        out.messages = r.messages;
        payload = { ...payload, messages: r.messages };
      }
    }
    return out;
  }

  /**
   * Lädt externe Befehle aus hooks.json:
   *   { "before:send": [{ "command": "node hooks/mein-filter.mjs" }] }
   * Der Befehl bekommt das Ereignis als JSON auf stdin.
   *   Exit 0 + JSON {"messages":[…]} auf stdout → Nachrichten ersetzen
   *   Exit 2 → blockieren (stderr = Grund)
   *   sonst  → ignorieren (Fehler wird geloggt)
   */
  loadShellHooks(file = resolve(process.env.SNAPER_HOOKS ?? "hooks.json")): this {
    if (!existsSync(file)) return this;
    const cfg = JSON.parse(readFileSync(file, "utf8")) as Partial<Record<HookEvent, { command: string; timeoutSec?: number }[]>>;
    for (const [event, list] of Object.entries(cfg)) {
      for (const h of list ?? []) this.on(event as HookEvent, (p) => runShellHook(h.command, p, h.timeoutSec ?? 30));
    }
    return this;
  }
}

export function runShellHook(command: string, payload: HookPayload, timeoutSec = 30): Promise<HookResult | void> {
  return new Promise((done) => {
    const child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutSec * 1000);
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      console.error(`⚠️ Hook „${command}“: ${e.message}`);
      done();
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code === 2) return done({ block: stderr.trim() || `blockiert von ${command}` });
      if (code !== 0) {
        console.error(`⚠️ Hook „${command}“ Exit ${code}: ${stderr.trim()}`);
        return done();
      }
      const text = stdout.trim();
      if (!text) return done();
      try {
        const r = JSON.parse(text) as HookResult;
        done(Array.isArray(r.messages) ? { messages: r.messages.map(String) } : undefined);
      } catch {
        done();
      }
    });
    child.stdin.end(JSON.stringify(payload));
  });
}
