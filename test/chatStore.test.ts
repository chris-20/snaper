import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ChatStore, newMessages, slugify, type ChatMessage } from "../src/memory/chatStore.js";

const m = (from: string, text: string): ChatMessage => ({ from, text });

test("Dateiname aus Anzeigename", () => {
  assert.equal(slugify("Max Müller 🔥"), "max-muller");
  assert.equal(slugify("🔥"), "unbenannt");
});

test("Chat-Datei anlegen, anhängen, wieder lesen", () => {
  const store = new ChatStore(mkdtempSync(join(tmpdir(), "snaper-")));
  store.load("Max");
  store.append("Max", [m("Max", "hey"), m("Ich", "zeile 1\nzeile 2")]);
  const chat = store.load("Max");
  assert.equal(chat.name, "Max");
  assert.deepEqual(chat.history.map(({ from, text }) => ({ from, text })), [m("Max", "hey"), m("Ich", "zeile 1\nzeile 2")]);
  assert.match(readFileSync(store.path("Max"), "utf8"), /## Notizen/);
});

test("Notizen werden gelesen", async () => {
  const { parseChatFile } = await import("../src/memory/chatStore.js");
  const c = parseChatFile("# Lisa\n\n## Notizen\nmag Katzen\nlocker\n\n## Verlauf\n- 2026-01-01 10:00 · Lisa: hi\n", "x");
  assert.equal(c.notes, "mag Katzen\nlocker");
  assert.equal(c.history.length, 1);
});

test("newMessages findet nur das Neue", () => {
  const known = [m("Max", "a"), m("Ich", "b"), m("Max", "c")];
  // Seite zeigt die letzten Nachrichten + 2 neue
  assert.deepEqual(newMessages(known, [m("Ich", "b"), m("Max", "c"), m("Max", "d"), m("Max", "e")]), [m("Max", "d"), m("Max", "e")]);
  // Nichts Neues
  assert.deepEqual(newMessages(known, [m("Max", "c")]), []);
  // Leerer Verlauf → alles neu
  assert.deepEqual(newMessages([], [m("Max", "x")]), [m("Max", "x")]);
});

test("Status-Abschnitt: lesen, ändern, Verlauf bleibt erhalten", () => {
  const store = new ChatStore(mkdtempSync(join(tmpdir(), "snaper-")));
  store.append("Lena", [m("Lena", "hi")]);
  store.updateStatus("Lena", { phase: 3, paused: true, pauseReason: "Treffen bestätigen: Sa 15 Uhr" });
  store.addNotes("Lena", ["mag Hunde", "mag Hunde"]);
  const c = store.load("Lena");
  assert.equal(c.status.phase, 3);
  assert.equal(c.status.paused, true);
  assert.equal(c.status.pauseReason, "Treffen bestätigen: Sa 15 Uhr");
  assert.equal(c.notes.match(/mag Hunde/g)?.length, 1);
  assert.equal(c.history.length, 1);
});

test("Marker wie [Snap] stören die Erkennung neuer Nachrichten nicht", async () => {
  const { SNAP_MARKER } = await import("../src/memory/chatStore.js");
  const known = [m("Lena", "a"), m("Ich", "b"), m("Lena", SNAP_MARKER)];
  assert.deepEqual(newMessages(known, [m("Lena", "a"), m("Ich", "b"), m("Lena", "c")]), [m("Lena", "c")]);
});
