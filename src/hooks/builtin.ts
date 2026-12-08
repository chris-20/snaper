import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { HookBus } from "./bus.js";

/** Typische KI-Formulierungen, die nie rausgehen dürfen. */
const AI_TELLS = [/als (eine )?ki\b/i, /sprachmodell/i, /language model/i, /\bas an ai\b/i, /ich bin ein (chat)?bot/i];

/** Glättet Dinge, die am Handy niemand tippt. */
export function humanize(text: string): string {
  return text
    .replace(/\s*[—–]\s*/g, " - ") // Gedankenstriche
    .replace(/[„“”]/g, '"')
    .replace(/…/g, "...")
    .replace(/\s{2,}/g, " ")
    .trim();
}

/** macOS-Mitteilung (auf anderen Systemen nur Konsole). */
function notify(title: string, text: string) {
  console.log(`\n🔔 ${title}: ${text}\n`);
  if (process.platform === "darwin") {
    const esc = (s: string) => s.replace(/["\\]/g, "");
    execFile("osascript", ["-e", `display notification "${esc(text)}" with title "${esc(title)}" sound name "Ping"`], () => {});
  }
}

/** Fasst Nachrichten zu einer zusammen: „oh nice“ + „wo warst du“ → „oh nice, wo warst du“. */
export function mergeMessages(msgs: string[]): string[] {
  if (msgs.length < 2) return msgs;
  const joined = msgs.reduce((a, b) => (/[.!?…)\p{Extended_Pictographic}]$/u.test(a) ? `${a} ${b}` : `${a}, ${b}`));
  return [joined];
}

export function registerBuiltinHooks(bus: HookBus, logFile: string, opts: { mergeChance?: number; rng?: () => number } = {}): HookBus {
  const rng = opts.rng ?? Math.random;
  mkdirSync(dirname(logFile), { recursive: true });
  const log = (line: string) => appendFileSync(logFile, `${new Date().toISOString()} ${line}\n`);

  bus.on("before:send", (p) => {
    let msgs = (p.messages as string[]).map(humanize).filter(Boolean);
    if (msgs.length > 1 && rng() < (opts.mergeChance ?? 0)) msgs = mergeMessages(msgs);
    const bad = msgs.find((m) => AI_TELLS.some((re) => re.test(m)));
    if (bad) return { block: `klingt nach KI: „${bad}“` };
    return { messages: msgs };
  });

  bus.on("handoff", (p) => {
    notify(`Snaper: ${p.chat}`, `Bitte selbst übernehmen – ${p.reason}`);
  });

  bus.on("decision", (p) => {
    const d = p.decision as { action: string; lage?: string };
    log(`${p.chat} ${d.action}${d.lage ? ` – ${d.lage}` : ""}`);
  });
  bus.on("phase:changed", (p) => log(`${p.chat} Phase ${p.from} → ${p.to}`));
  bus.on("sent", (p) => log(`${p.chat} → ${(p.messages as string[]).join(" | ")}`));
  bus.on("handoff", (p) => log(`${p.chat} HANDOFF ${p.reason}`));
  return bus;
}
