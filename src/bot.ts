import { config } from "./config.js";
import { between, readingDelay, sleep, splitIntoBursts, thinkingDelay } from "./human/timing.js";
import { ChatStore, ME, newMessages } from "./memory/chatStore.js";
import type { Responder } from "./reply/responder.js";
import type { SnapchatClient } from "./snapchat/client.js";

const log = (...a: unknown[]) => console.log(new Date().toLocaleTimeString(), ...a);

/**
 * Ein Durchlauf: neue Snaps ansehen, dann neue Chats lesen und beantworten.
 * Bewusst nacheinander, in einem Tempo wie am Handy.
 */
export async function tick(sc: SnapchatClient, store: ChatStore, responder: Responder): Promise<void> {
  const chats = await sc.listChats();

  for (const c of chats.filter((c) => c.hasNewSnap)) {
    log(`📸 Neuer Snap von ${c.name} – ansehen`);
    await sc.viewSnap(c.name).catch((e) => log(`   ⚠️ ${e.message}`));
    await sleep(between(Math.random, 1000, 3000));
    // Nach einem Snap auch in den Chat schauen
    c.hasNewChat = true;
  }

  for (const c of chats.filter((c) => c.hasNewChat)) {
    await handleChat(sc, store, responder, c.name);
    await sleep(between(Math.random, 2000, 6000));
  }
}

export async function handleChat(
  sc: SnapchatClient,
  store: ChatStore,
  responder: Responder,
  name: string,
): Promise<void> {
  await sc.openChat(name);
  const chat = store.load(name);
  const visible = await sc.readMessages();
  const fresh = newMessages(chat.history, visible);
  if (!fresh.length) return;
  store.append(name, fresh);

  // Nur antworten, wenn das Letzte von der anderen Person kommt.
  const incoming = fresh.filter((m) => m.from !== ME);
  if (!incoming.length || fresh[fresh.length - 1].from === ME) return;

  log(`💬 ${name}: ${incoming.length} neue Nachricht(en)`);
  await sleep(readingDelay(incoming.map((m) => m.text).join(" ")));

  const reply = await responder.reply({ chat: store.load(name), incoming });
  if (!reply) return;

  await sleep(thinkingDelay(reply));
  await sc.sendReply(reply);
  store.append(name, splitIntoBursts(reply).map((text) => ({ from: ME, text })));
  log(`✅ an ${name} gesendet`);
}

export async function watch(sc: SnapchatClient, store: ChatStore, responder: Responder): Promise<never> {
  log("👀 Watch-Modus läuft (Strg+C zum Beenden)");
  for (;;) {
    try {
      await tick(sc, store, responder);
    } catch (e) {
      log(`⚠️ ${(e as Error).message}`);
    }
    await sleep(between(Math.random, config.pollMinSec, config.pollMaxSec) * 1000);
  }
}
