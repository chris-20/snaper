import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Decision } from "../conversation/phases.js";
import { decisionSchema, incomingImages, systemPrompt, userPrompt } from "./prompt.js";
import type { ReplyContext, Responder } from "./responder.js";

interface Raw {
  lage: string;
  action: Decision["action"];
  messages: string[];
  phase: number;
  proposed_meetup: boolean;
  meetup_response: Decision["meetupResponse"];
  meetup: string;
  notes: string;
  lernen: string;
  handoff_reason: string;
}

/**
 * Lässt Claude Code (CLI, `claude -p`) die Antwort schreiben – mit deinem
 * normalen Claude-Login, ohne API-Key.
 *
 * Wichtig für die Kosten: eigener Systemprompt, keine Tools, keine MCP-Server,
 * keine Settings-Dateien. Sonst lädt Claude Code ~90k Tokens Standard-Kontext
 * pro Aufruf (gemessen: 0,70 $ statt 0,014 $).
 */
export class ClaudeCodeResponder implements Responder {
  private cwd = mkdtempSync(join(tmpdir(), "snaper-claude-"));

  constructor(
    private opts: { model?: string; bin?: string; timeoutMs?: number } = {},
  ) {}

  async decide(ctx: ReplyContext): Promise<Decision> {
    const args = [
      "-p",
      "--output-format", "json",
      "--no-session-persistence",
      "--tools", "",
      "--strict-mcp-config",
      "--setting-sources", "",
      "--system-prompt", systemPrompt(),
      "--json-schema", JSON.stringify(decisionSchema),
    ];
    if (this.opts.model) args.push("--model", this.opts.model);

    // Mit Bildern: stream-json, damit die Bilder als echte Bild-Eingabe ankommen (keine Tools, keine Dateien).
    const images = incomingImages(ctx);
    let stdin = userPrompt(ctx);
    if (images.length) {
      args[args.indexOf("json")] = "stream-json";
      args.push("--input-format", "stream-json", "--verbose");
      const content = [
        { type: "text", text: stdin },
        ...images.map((i) => ({ type: "image", source: { type: "base64", media_type: i.mediaType, data: i.data } })),
      ];
      stdin = JSON.stringify({ type: "user", message: { role: "user", content } }) + "\n";
    }

    const raw = await run(this.opts.bin ?? process.env.SNAPER_CLAUDE_BIN ?? "claude", args, stdin, this.cwd, this.opts.timeoutMs ?? 180_000);
    // stream-json: eine Zeile pro Ereignis, das Ergebnis steht in der letzten „result“-Zeile.
    const out = images.length ? (raw.trim().split("\n").reverse().find((l) => l.includes('"type":"result"')) ?? raw) : raw;
    let res: { is_error?: boolean; result?: string; structured_output?: Raw; total_cost_usd?: number };
    try {
      res = JSON.parse(out);
    } catch {
      throw new Error(`Claude Code: unerwartete Ausgabe: ${out.slice(0, 200)}`);
    }
    if (res.is_error || !res.structured_output) throw new Error(`Claude Code: ${res.result ?? "keine strukturierte Antwort"}`);
    if (process.env.SNAPER_DEBUG) console.log(`   (Claude: ${res.total_cost_usd?.toFixed(4)} $)`);

    const r = res.structured_output;
    return {
      lage: r.lage || undefined,
      action: r.action,
      messages: r.messages ?? [],
      phase: r.phase,
      proposedMeetup: r.proposed_meetup,
      meetupResponse: r.meetup_response,
      meetup: cleanMeetup(r.meetup),
      notes: r.notes?.trim() || undefined,
      lernen: r.lernen?.trim() || undefined,
      handoffReason: r.handoff_reason || undefined,
    };
  }
}

function run(bin: string, args: string[], stdin: string, cwd: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`Claude Code: Zeitüberschreitung nach ${timeoutMs / 1000}s`));
    }, timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => {
      clearTimeout(timer);
      reject(new Error(`Claude Code nicht startbar (${bin}): ${e.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !out.trim()) reject(new Error(`Claude Code Exit ${code}: ${err.trim().slice(0, 300)}`));
      else resolve(out);
    });
    child.stdin.end(stdin);
  });
}

/** Leere/Platzhalter-Werte („""“, „-“, „keins“, „none“) zählen nicht als Termin. */
export function cleanMeetup(v: string | undefined): string | undefined {
  const t = (v ?? "").replace(/^["'„“\s]+|["'“”\s]+$/g, "").trim();
  return !t || /^(-|none|null|keins?|kein termin|n\/a)$/i.test(t) ? undefined : t;
}
