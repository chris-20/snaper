import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { StateStore } from "../src/conversation/state.js";
import { createDashboard } from "../src/dashboard.js";
import { ChatStore, ME } from "../src/memory/chatStore.js";
import { tmp } from "./helpers.js";

test("Zwei StateStores (Bot + Dashboard) sehen die Änderungen des anderen", () => {
  const f = join(tmp(), "state.json");
  const bot = new StateStore(f), dash = new StateStore(f);
  bot.enqueue("Lena", new Date(Date.now() + 3600_000), new Date(), "spiegeln");
  dash.enqueue("Lena", new Date(Date.now() - 1000), new Date(), "von dir: jetzt");
  bot.markSent("Max");
  assert.deepEqual(bot.due(), ["Lena"], "Bot sieht das „jetzt“ aus dem Dashboard");
  assert.ok(dash.lastOut("Max"), "markSent überschreibt die Warteschlange nicht");
});

test("Dashboard-API: Übersicht, Chat bearbeiten, Antwortzeit setzen, Dateien schützen", async () => {
  const root = tmp();
  const chatsDir = join(root, "chats"), stateDir = join(root, "state");
  mkdirSync(stateDir);
  const store = new ChatStore(chatsDir);
  store.append("Lena", [{ from: "Lena", text: "hey" }, { from: ME, text: "na?" }]);
  store.append("Max", [{ from: "Max", text: "yo" }]);
  store.updateStatus("Tom", { paused: true, pauseReason: "fragt ob Bot" });

  const server = createDashboard({ chatsDir, stateDir, root }).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const call = async (path: string, body?: unknown) => {
    const r = await fetch(base + path, body === undefined ? {} : { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: r.status, json: (await r.json()) as any };
  };

  try {
    const turn = Object.fromEntries((await call("/api/overview")).json.chats.map((c: any) => [c.name, c.turn]));
    assert.deepEqual(turn, { Lena: "sie", Max: "offen", Tom: "du" });

    await call("/api/chat?name=Max", { notes: "- mag Hunde", status: { phase: 3, paused: false } });
    const max = store.load("Max");
    assert.equal(max.notes, "- mag Hunde");
    assert.equal(max.status.phase, 3);
    assert.equal(max.history.length, 1, "Verlauf bleibt");

    await call("/api/chat?name=Tom", { status: { paused: false } });
    assert.equal(store.load("Tom").status.pauseReason, undefined, "Fortsetzen löscht den Pausegrund");

    await call("/api/queue?name=Max", { inMin: 0 });
    assert.deepEqual(new StateStore(join(stateDir, "state.json")).due(), ["Max"]);
    assert.equal((await call("/api/overview")).json.chats.find((c: any) => c.name === "Max").turn, "bot");
    await call("/api/queue?name=Max", { inMin: null });
    assert.deepEqual(new StateStore(join(stateDir, "state.json")).due(), []);

    assert.equal((await call("/api/file?name=../package.json")).status, 403);
    assert.equal((await call("/api/file?name=einstellungen.json", "{kaputt")).status, 400);
    await call("/api/file?name=einstellungen.json", '{"dryRun": true}');
    assert.equal(readFileSync(join(root, "einstellungen.json"), "utf8"), '{"dryRun": true}');
    assert.equal((await call("/api/overview")).json.settings.dryRun, true);
  } finally {
    server.close();
  }
});
