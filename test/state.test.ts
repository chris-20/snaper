import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { StateStore } from "../src/conversation/state.js";
import { tmp } from "./helpers.js";

test("chatKey: gleiche Anzeigenamen bekommen eigene, feste Schlüssel", () => {
  const s = new StateStore(join(tmp(), "state.json"));
  assert.equal(s.chatKey("a", "Max"), "Max");
  assert.equal(s.chatKey("b", "Max"), "Max (2)");
  assert.equal(s.chatKey("c", "Max"), "Max (3)");
  assert.equal(s.chatKey("a", "Max"), "Max", "bleibt fest");
  assert.equal(s.chatKey("a", "Maximilian"), "Max", "auch nach Umbenennung");
  assert.equal(s.chatId("Max (2)"), "b");
  assert.equal(s.chatKey(undefined, "Tom"), "Tom", "ohne ID: Anzeigename");
});

test("changed: Bot wacht auf, wenn das Dashboard state.json ändert", async () => {
  const f = join(tmp(), "state.json");
  const bot = new StateStore(f), dash = new StateStore(f);
  bot.beat("wartet", 1000);
  assert.equal(await bot.changed(100), false, "ruhig → Timeout");
  const woke = bot.changed(5000);
  setTimeout(() => dash.enqueue("Lena", new Date(), new Date(), "von dir: jetzt"), 50);
  assert.equal(await woke, true);
});
