import { watch, handleChat } from "./bot.js";
import { connect } from "./browser.js";
import { config } from "./config.js";
import { splitIntoBursts } from "./human/timing.js";
import { inspect } from "./inspect.js";
import { ChatStore, ME } from "./memory/chatStore.js";
import { ManualResponder } from "./reply/responder.js";
import { SnapchatClient } from "./snapchat/client.js";

const HELP = `snaper – Befehle:
  npm run chrome                       Chrome mit Snaper-Profil starten (zuerst!)
  npm run inspect                      Seite analysieren → debug/…
  npm run chats                        Chatliste mit Status anzeigen
  npm run read  -- "Max"               Chat öffnen, sichtbare Nachrichten zeigen
  npm run send  -- "Max" "hey 👋"      Nachricht schreiben (Leerzeile = 2 Nachrichten)
  npm run watch                        Snaps öffnen, neue Chats beantworten (du tippst)
  npm run watch -- "Max"               nur diesen einen Chat einmal bearbeiten`;

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  if (!cmd || cmd === "help") return console.log(HELP);

  const { page, close } = await connect();
  const sc = new SnapchatClient(page);
  const store = new ChatStore(config.chatsDir);

  try {
    switch (cmd) {
      case "inspect": {
        const dir = await inspect(page);
        console.log(`\n📁 Gespeichert in ${dir}`);
        break;
      }
      case "chats": {
        await sc.ready();
        for (const c of await sc.listChats()) {
          const icon = c.hasNewSnap ? "📸" : c.hasNewChat ? "💬" : "  ";
          console.log(`${icon} ${c.name.padEnd(24)} ${c.status}`);
        }
        break;
      }
      case "read": {
        const [name] = args;
        if (!name) throw new Error('Name fehlt: npm run read -- "Max"');
        await sc.ready();
        await sc.openChat(name);
        for (const m of await sc.readMessages()) console.log(`${m.from === ME ? "→" : "←"} ${m.from}: ${m.text}`);
        break;
      }
      case "send": {
        const [name, ...rest] = args;
        const text = rest.join(" ").replace(/\\n/g, "\n");
        if (!name || !text) throw new Error('Benutzung: npm run send -- "Max" "hey 👋"');
        await sc.ready();
        await sc.openChat(name);
        await sc.sendReply(text);
        store.append(name, splitIntoBursts(text).map((t) => ({ from: ME, text: t })));
        console.log(`✅ an ${name} gesendet`);
        break;
      }
      case "watch": {
        await sc.ready();
        const responder = new ManualResponder();
        if (args[0]) await handleChat(sc, store, responder, args[0]);
        else await watch(sc, store, responder);
        break;
      }
      default:
        console.log(HELP);
    }
  } finally {
    await close();
  }
}

main().catch((e) => {
  console.error(`❌ ${(e as Error).message}`);
  process.exit(1);
});
