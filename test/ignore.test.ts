import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SnapBot } from "../src/bot.js";
import { ConversationEngine } from "../src/conversation/engine.js";
import { StateStore } from "../src/conversation/state.js";
import type { SnapchatClient } from "../src/snapchat/client.js";
import { deps } from "./helpers.js";

test("Ignorierte Chats (Team Snapchat, My AI) werden weder eingeplant noch geöffnet", async () => {
  const d = deps([]);
  const state = new StateStore(join(d.dir, "state.json"));
  const opened: string[] = [];
  const sc = {
    listChats: async () => ["Team Snapchat", "My AI", "Lena"].map((name) => ({ id: name, name, status: "Neuer Chat", hasNewSnap: false, hasNewChat: true })),
    openChat: async (n: string) => void opened.push(n),
  } as unknown as SnapchatClient;
  const bot = new SnapBot(sc, d.store, state, new ConversationEngine(d), d.hooks, d.settings);

  await bot.scan();
  assert.deepEqual(state.queued().map((q) => q.chat), ["Lena"]);

  // vorher schon eingeplant, dann auf die Liste gesetzt: austragen, nicht öffnen
  state.dequeue("Lena");
  state.enqueue("My AI", new Date(Date.now() - 1000), new Date(), "alt");
  await bot.processDue();
  assert.deepEqual(state.queued(), []);
  assert.deepEqual(opened, []);
});
