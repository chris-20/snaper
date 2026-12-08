import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SnapBot } from "../src/bot.js";
import { ConversationEngine } from "../src/conversation/engine.js";
import { StateStore } from "../src/conversation/state.js";
import type { SnapchatClient } from "../src/snapchat/client.js";
import { deps } from "./helpers.js";

const H = 3_600_000;
const ago = (h: number) => new Date(Date.now() - h * H);

test("Funkstille: Bot plant genau einmal Nachhaken, nur bei echten Gesprächen", async () => {
  // immer „wach“, damit der Test nicht von der Uhrzeit abhängt
  const d = deps([], { sleepFrom: "00:00", sleepUntil: "00:00", busy: [] });
  const state = new StateStore(join(d.dir, "state.json"));
  const sc = { listChats: async () => [] } as unknown as SnapchatClient;
  const bot = new SnapBot(sc, d.store, state, new ConversationEngine(d), d.hooks, d.settings);

  state.chatKey("id-lena", "Lena");
  d.store.append("Lena", [
    { from: "Lena", text: "hi", at: ago(60) }, { from: "Lena", text: "na", at: ago(59) },
    { from: "Lena", text: "lol", at: ago(58) }, { from: "Ich", text: "und dann?", at: ago(50) },
  ]);
  state.chatKey("id-tom", "Tom"); // nur eine Nachricht von Tom: kein echtes Gespräch
  d.store.append("Tom", [{ from: "Tom", text: "yo", at: ago(60) }, { from: "Ich", text: "hey", at: ago(50) }]);
  state.chatKey("id-max", "Max"); // erst vor 2 Std. geschrieben
  d.store.append("Max", [
    { from: "Max", text: "a", at: ago(5) }, { from: "Max", text: "b", at: ago(4) },
    { from: "Max", text: "c", at: ago(3) }, { from: "Ich", text: "d", at: ago(2) },
  ]);

  await bot.scan();
  assert.deepEqual(state.queued().map((q) => [q.chat, q.why]), [["Lena", "nachhaken"]]);

  // nachgehakt (egal ob gesendet) → bei derselben Funkstille nie wieder
  state.dequeue("Lena");
  d.store.updateStatus("Lena", { followedUp: "2099-01-01 00:00" });
  await bot.scan();
  assert.equal(state.queued().length, 0);
});
