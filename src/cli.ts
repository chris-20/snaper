import { join } from "node:path";
import { createApp } from "./app.js";
import { SnapBot } from "./bot.js";
import { connect } from "./browser.js";
import { config } from "./config.js";
import { PHASES } from "./conversation/phases.js";
import { StateStore } from "./conversation/state.js";
import { sleep, splitIntoBursts } from "./human/timing.js";
import { inspect } from "./inspect.js";
import { ME } from "./memory/chatStore.js";
import { simulate } from "./sim.js";
import { SnapchatClient } from "./snapchat/client.js";

const HELP = `snaper – Befehle:
  npm run chrome                         Chrome mit Snaper-Profil starten (zuerst!)
  npm run inspect                        Seite analysieren → debug/…
  npm run chats                          Chatliste mit Status anzeigen
  npm run read  -- "Max"                 Chat öffnen, sichtbare Nachrichten zeigen
  npm run send  -- "Max" "hey 👋"        Nachricht schreiben (\\n = neue Nachricht)
  npm run watch                          Bot: Snaps/Chats bemerken, realistisch antworten
  npm run watch -- "Max"                 nur diesen Chat sofort bearbeiten
  npm run sim   -- "Lena"                Simulator ohne Browser: du spielst Lena
  npm run status                         Phasen, Pausen, geplante Antworten
  npm run weiter -- "Max" ["Sa 15 Uhr Stadtwald"]
                                         Pause aufheben (optional: Treffen eintragen)
  npm run dashboard                      Cockpit im Browser: http://127.0.0.1:4777`;

async function withSnapchat<T>(fn: (sc: SnapchatClient) => Promise<T>): Promise<T> {
  const { page, close } = await connect();
  try {
    const sc = new SnapchatClient(page);
    await sc.ready();
    return await fn(sc);
  } finally {
    await close();
  }
}

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const app = createApp();
  const state = new StateStore(join(config.stateDir, "state.json"));

  switch (cmd) {
    case "inspect": {
      const { page, close } = await connect();
      try {
        console.log(`\n📁 Gespeichert in ${await inspect(page)}`);
      } finally {
        await close();
      }
      break;
    }
    case "chats":
      await withSnapchat(async (sc) => {
        for (const c of await sc.listChats()) {
          const icon = c.hasNewSnap ? "📸" : c.hasNewChat ? "💬" : "  ";
          console.log(`${icon} ${c.name.padEnd(24)} ${c.status}`);
        }
      });
      break;
    case "read": {
      const [name] = args;
      if (!name) throw new Error('Name fehlt: npm run read -- "Max"');
      await withSnapchat(async (sc) => {
        await sc.openChat(state.chatId(name) ?? name);
        for (const m of await sc.readMessages()) console.log(`${m.from === ME ? "→" : "←"} ${m.from}: ${m.text}`);
        await sc.closeChat(state.chatId(name) ?? name);
      });
      break;
    }
    case "send": {
      const [name, ...rest] = args;
      const text = rest.join(" ").replace(/\\n/g, "\n\n");
      if (!name || !text) throw new Error('Benutzung: npm run send -- "Max" "hey 👋"');
      await withSnapchat(async (sc) => {
        await sc.openChat(state.chatId(name) ?? name);
        await sc.sendReply(text);
        app.store.append(name, splitIntoBursts(text).map((t) => ({ from: ME, text: t })));
        state.markSent(name);
        console.log(`✅ an ${name} gesendet`);
        await sc.closeChat(state.chatId(name) ?? name);
      });
      break;
    }
    case "watch":
      if (args[0]) {
        await withSnapchat((sc) => new SnapBot(sc, app.store, state, app.engine, app.hooks, app.settings).handle(args[0]));
        break;
      }
      // Läuft tagelang: Chrome-Absturz, Mac-Ruhezustand, hängende Seite → kurz warten, neu verbinden, Seite neu laden.
      for (let round = 0; ; round++) {
        try {
          const { page, close } = await connect();
          try {
            if (round) await page.reload({ waitUntil: "domcontentloaded" });
            const sc = new SnapchatClient(page);
            await sc.ready(60_000);
            await new SnapBot(sc, app.store, state, app.engine, app.hooks, app.settings).watch();
          } finally {
            await close().catch(() => {});
          }
        } catch (e) {
          console.error(`❌ ${(e as Error).message} → neuer Verbindungsversuch in 1 Min.`);
          await sleep(60_000);
        }
      }
    case "sim":
      await simulate(args[0] ?? "Testperson");
      break;
    case "status": {
      const { readdirSync } = await import("node:fs");
      for (const f of readdirSync(config.chatsDir).filter((f) => f.endsWith(".md") && !f.startsWith("_"))) {
        const c = app.store.load(f.replace(/\.md$/, ""));
        const st = c.status;
        console.log(
          `${st.paused ? "🙋" : "  "} ${c.name.padEnd(20)} Phase ${st.phase} ${PHASES[st.phase].padEnd(12)}` +
            `${st.paused ? ` pausiert: ${st.pauseReason}` : ""}${st.meetup ? ` 📅 ${st.meetup}` : ""}`,
        );
      }
      for (const q of state.queued()) console.log(`⏰ ${q.chat}: Antwort geplant ${new Date(q.dueAt).toLocaleString("de-DE")} (${q.why})`);
      break;
    }
    case "weiter": {
      const [name, meetup] = args;
      if (!name) throw new Error('Benutzung: npm run weiter -- "Max" ["Sa 15 Uhr Stadtwald"]');
      app.store.updateStatus(name, { paused: false, pauseReason: undefined, ...(meetup ? { meetup, phase: 7 } : {}) });
      console.log(`▶️ ${name} läuft wieder${meetup ? ` – Treffen: ${meetup}` : ""}`);
      break;
    }
    case "dashboard": {
      const { createDashboard } = await import("./dashboard.js");
      const port = Number(process.env.SNAPER_DASHBOARD_PORT ?? 4777);
      // Nur localhost: Das Dashboard zeigt private Chats und kann sie ändern.
      createDashboard().listen(port, "127.0.0.1", () => console.log(`🖥  Cockpit: http://127.0.0.1:${port}`));
      await new Promise(() => {});
      break;
    }
    default:
      console.log(HELP);
  }
}

main().catch((e) => {
  console.error(`❌ ${(e as Error).message}`);
  process.exit(1);
});
