import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join, resolve } from "node:path";
import { config } from "./config.js";
import { maxAllowedPhase, PHASES } from "./conversation/phases.js";
import { StateStore } from "./conversation/state.js";
import { ChatStore, fmtDate, writeAtomic, isMarker, ME, type ChatFile, type ChatStatus } from "./memory/chatStore.js";
import { isIgnored, loadSettings } from "./settings.js";

/** Dateien, die im Dashboard bearbeitet werden dürfen (sonst nichts). */
const FILES = ["persona.md", "playbook/gespraech.md", "lernen.md", "einstellungen.json", "hooks.json"];

const tail = (file: string, n: number) => (existsSync(file) ? readFileSync(file, "utf8").trimEnd().split("\n").slice(-n) : []);

/** Wer ist dran? Gleiche Logik, die man beim Draufschauen im Kopf macht. */
function whoseTurn(c: ChatFile, queued: boolean): string {
  if (c.status.paused) return "du"; // Übergabe: du übernimmst
  if (queued) return "bot";
  const last = c.history.filter((m) => !isMarker(m)).at(-1) ?? c.history.at(-1);
  if (!last) return "leer";
  return last.from === ME ? "sie" : "offen"; // offen = Bot hat entschieden zu warten oder es noch nicht bemerkt
}

/** Warum (noch) kein Treffen: Fortschritt zu den harten Regeln. */
function gate(c: ChatFile, s: ReturnType<typeof loadSettings>) {
  const inbound = c.history.filter((m) => m.from !== ME);
  return {
    maxPhase: maxAllowedPhase(c, s),
    inbound: inbound.length,
    inboundNeeded: s.minInboundForHint,
    days: new Set(inbound.map((m) => (m.at ? fmtDate(m.at) : ""))).size,
    daysNeeded: s.minDaysForHint,
    declines: c.status.declines,
    maxDeclines: s.maxDeclines,
  };
}

export function createDashboard(opts: { chatsDir?: string; stateDir?: string; root?: string } = {}) {
  const root = resolve(opts.root ?? ".");
  const store = new ChatStore(opts.chatsDir ?? config.chatsDir);
  const stateDir = opts.stateDir ?? config.stateDir;
  const state = new StateStore(join(stateDir, "state.json"));
  const chatsDir = opts.chatsDir ?? config.chatsDir;

  const chats = () =>
    readdirSync(chatsDir)
      .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
      .map((f) => store.load(f.replace(/\.md$/, "")));

  const overview = () => {
    const settings = loadSettings(join(root, "einstellungen.json"));
    const queue = Object.fromEntries(state.queued().map((q) => [q.chat, q]));
    return {
      now: new Date().toISOString(),
      bot: state.heartbeat(),
      settings: { dryRun: settings.dryRun, responder: settings.responder, model: settings.model, sleepFrom: settings.sleepFrom, sleepUntil: settings.sleepUntil },
      chats: chats().map((c) => {
        const last = c.history.at(-1);
        return {
          name: c.name,
          phase: c.status.phase,
          phaseLabel: PHASES[c.status.phase],
          paused: c.status.paused,
          pauseReason: c.status.pauseReason,
          meetup: c.status.meetup,
          turn: isIgnored(settings, c.name) ? "ignoriert" : whoseTurn(c, !!queue[c.name]),
          queue: queue[c.name],
          last: last && { from: last.from, text: last.text, at: last.at },
          count: c.history.length,
        };
      }),
      log: [...tail(state.logFile, 150).map((l) => ({ src: "bot", l })), ...tail(join(stateDir, "events.log"), 150).map((l) => ({ src: "event", l }))]
        .sort((a, b) => a.l.localeCompare(b.l)) // Zeilen beginnen mit ISO-Zeit
        .slice(-200),
    };
  };

  const chat = (name: string) => {
    const c = store.load(name);
    return { ...c, phases: PHASES, gate: gate(c, loadSettings(join(root, "einstellungen.json"))), queue: state.queued().find((q) => q.chat === c.name) };
  };

  async function route(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? "/", "http://x");
    const name = url.searchParams.get("name") ?? "";
    const body = async () => {
      let s = "";
      for await (const ch of req) s += ch;
      return s;
    };
    const json = (v: unknown, code = 200) => {
      res.writeHead(code, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(v));
    };
    const post = req.method === "POST";

    if (url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(readFileSync(new URL("./dashboard.html", import.meta.url), "utf8")); // pro Aufruf: Layout-Änderungen ohne Neustart
    }
    if (url.pathname === "/favicon.svg" || url.pathname === "/favicon.ico") {
      res.writeHead(200, { "content-type": "image/svg+xml", "cache-control": "max-age=3600" });
      return res.end(readFileSync(new URL("./icon.svg", import.meta.url)));
    }
    if (url.pathname === "/api/overview") return json(overview());

    if (url.pathname === "/api/chat") {
      if (!name) return json({ error: "name fehlt" }, 400);
      if (post) {
        const patch = JSON.parse(await body()) as { notes?: string; status?: Partial<ChatStatus> };
        const c = store.load(name);
        if (typeof patch.notes === "string") c.notes = patch.notes.trim();
        if (patch.status) {
          const st = { ...c.status, ...patch.status };
          st.phase = Math.min(7, Math.max(1, Number(st.phase) || 1));
          st.meetAsks = Math.max(0, Number(st.meetAsks) || 0);
          st.declines = Math.max(0, Number(st.declines) || 0);
          st.paused = !!st.paused;
          for (const k of ["pauseReason", "meetup", "lastDecline", "firstContact"] as const) if (!st[k]) delete st[k];
          if (!st.paused) delete st.pauseReason;
          c.status = st;
        }
        store.save(c);
      }
      return json(chat(name));
    }

    // Antwortzeit: {inMin: 0} = jetzt, {inMin: 30} = in 30 Min, {inMin: null} = nicht antworten
    if (url.pathname === "/api/queue" && post) {
      const { inMin } = JSON.parse(await body()) as { inMin: number | null };
      if (inMin === null) state.dequeue(name);
      else state.enqueue(name, new Date(Date.now() + inMin * 60_000), new Date(), inMin ? `von dir gesetzt: in ${inMin} Min.` : "von dir: jetzt");
      return json({ ok: true });
    }

    if (url.pathname === "/api/file") {
      if (!FILES.includes(name)) return json({ error: "Datei nicht erlaubt" }, 403);
      const p = join(root, name);
      if (post) {
        const text = await body();
        if (name.endsWith(".json")) {
          try {
            JSON.parse(text);
          } catch (e) {
            return json({ error: `Kein gültiges JSON: ${(e as Error).message}` }, 400);
          }
        }
        writeAtomic(p, text);
      }
      const fallback = name === "persona.md" ? "persona.beispiel.md" : name.replace(/\.json$/, ".beispiel.json");
      return json({ name, files: FILES, exists: existsSync(p), text: existsSync(p) ? readFileSync(p, "utf8") : existsSync(join(root, fallback)) ? readFileSync(join(root, fallback), "utf8") : "" });
    }

    json({ error: "nicht gefunden" }, 404);
  }

  return createServer((req, res) =>
    route(req, res).catch((e) => {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: (e as Error).message }));
    }),
  );
}
