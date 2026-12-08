import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { SnapBot } from "../src/bot.js";
import { ConversationEngine } from "../src/conversation/engine.js";
import { StateStore } from "../src/conversation/state.js";
import type { SnapchatClient } from "../src/snapchat/client.js";
import { deps } from "./helpers.js";

const fakeClient = (connected: () => boolean, listChats: () => Promise<unknown>) =>
  ({
    listChats,
    waitForListChange: async () => false,
    page: { isClosed: () => !connected(), context: () => ({ browser: () => ({ isConnected: connected }) }) },
  }) as unknown as SnapchatClient;

test("watch: Dauerfehler → gibt nach 3 Runden auf (Aufrufer verbindet neu), Browser weg → sofort", async () => {
  const d = deps([]);
  const state = new StateStore(join(d.dir, "state.json"));
  let calls = 0;
  const flaky = fakeClient(() => true, async () => (calls++, Promise.reject(new Error("Selektor weg"))));
  await assert.rejects(new SnapBot(flaky, d.store, state, new ConversationEngine(d), d.hooks, d.settings).watch(), /Selektor weg/);
  assert.equal(calls, 3);

  calls = 0;
  const gone = fakeClient(() => false, async () => (calls++, Promise.reject(new Error("Target closed"))));
  await assert.rejects(new SnapBot(gone, d.store, state, new ConversationEngine(d), d.hooks, d.settings).watch(), /Target closed/);
  assert.equal(calls, 1);
});
