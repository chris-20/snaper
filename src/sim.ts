import { createInterface } from "node:readline/promises";
import { join } from "node:path";
import { createApp } from "./app.js";
import { config } from "./config.js";
import { PHASES } from "./conversation/phases.js";
import { planReply } from "./conversation/schedule.js";
import { SNAP_MARKER } from "./memory/chatStore.js";

/**
 * Simulator: Du spielst das Gegenüber im Terminal, der Bot antwortet wie auf
 * Snapchat – ohne Browser. Uhr ist simuliert, damit man Tage überspringen kann.
 * Chats landen in state/sim/ (getrennt von den echten).
 */
const HELP = `Befehle:  /snap  Snap schicken   /später 3h  Zeit vorspulen   /tag  nächster Tag 10 Uhr
          /status   /notizen   /weiter  Pause aufheben   /ende`;

export async function simulate(name: string): Promise<void> {
  let clock = new Date();
  const app = createApp({ chatsDir: join(config.stateDir, "sim"), now: () => clock });
  const { store, engine, settings } = app;
  let lastOut: Date | undefined;

  console.log(`🧪 Simulation mit „${name}“ (Antworten: ${settings.responder}${settings.model ? ", " + settings.model : ""})\n${HELP}\n`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const fmt = (d: Date) => d.toLocaleString("de-DE", { weekday: "short", hour: "2-digit", minute: "2-digit" });

  const prompt = () => {
    rl.setPrompt(`[${fmt(clock)}] ${name}: `);
    rl.prompt();
  };
  const piped = !process.stdin.isTTY;
  prompt();
  for await (const raw of rl) {
    const line = raw.trim();
    if (piped && line) console.log(line); // Eingabe im Log sichtbar machen
    try {
      if (await step(line)) break;
    } catch (e) {
      console.log(`   ⚠️ ${(e as Error).message}`);
    }
    prompt();
  }
  rl.close();
  console.log(`\n📄 Chat-Datei: ${store.path(name)}`);

  /** Eine Eingabezeile verarbeiten. true = beenden. */
  async function step(line: string): Promise<boolean> {
    if (!line) return false;
    if (line === "/ende") return true;
    if (line === "/status") {
      const st = store.load(name).status;
      console.log(`   Phase ${st.phase} (${PHASES[st.phase]}), Vorschläge ${st.meetAsks}, Absagen ${st.declines}, pausiert: ${st.paused ? st.pauseReason : "nein"}, Treffen: ${st.meetup ?? "-"}`);
      return false;
    }
    if (line === "/notizen") {
      console.log(store.load(name).notes || "   (keine)");
      return false;
    }
    if (line === "/weiter") {
      store.updateStatus(name, { paused: false, pauseReason: undefined });
      console.log("   ▶️ läuft wieder");
      return false;
    }
    if (line === "/tag") {
      clock = new Date(clock.getTime() + 86_400_000);
      clock.setHours(10, 0, 0, 0);
      return false;
    }
    const later = line.match(/^\/später\s+(\d+)\s*(m|h|d)?/);
    if (later) {
      const n = Number(later[1]) * ({ m: 60_000, h: 3_600_000, d: 86_400_000 }[later[2] ?? "h"] ?? 3_600_000);
      clock = new Date(clock.getTime() + n);
      return false;
    }

    const text = line === "/snap" ? SNAP_MARKER : line;
    const chat = store.load(name);
    const plan = planReply({ now: clock, noticedAt: clock, lastOutAt: lastOut, firstContact: chat.history.length === 0 }, settings);
    const secs = Math.round((plan.dueAt.getTime() - clock.getTime()) / 1000);
    const waited = secs < 60 ? `${secs} Sek.` : secs < 3600 ? `${Math.round(secs / 60)} Min.` : `${(secs / 3600).toFixed(1)} Std.`;

    const out = await engine.handle(name, [{ from: name, text, at: new Date(clock) }], async (msgs) => {
      clock = plan.dueAt; // Bot „liest“ erst zur geplanten Zeit
      console.log(`   ⏱  ${waited} später (${plan.why})`);
      for (const m of msgs) console.log(`[${fmt(clock)}] Ich: ${m}`);
    });

    if (out.status === "sent") lastOut = new Date(clock);
    else if (out.status === "handoff") console.log(`   🙋 HANDOFF: ${out.reason}${out.messages.length ? `\n   Vorschlag (nicht gesendet): ${out.messages.join(" | ")}` : ""}\n   → /weiter zum Fortsetzen`);
    else if (out.status === "wait") console.log(`   ⏸  (keine Antwort${out.reason ? ": " + out.reason : ""})`);
    else if (out.status === "paused") console.log(`   ⏸  pausiert: ${out.reason} → /weiter`);
    const st = store.load(name).status;
    if (out.decision) console.log(`   · Phase ${st.phase} ${PHASES[st.phase]}`);
    return false;
  }
}
