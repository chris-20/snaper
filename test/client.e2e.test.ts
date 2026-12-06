/**
 * Ende-zu-Ende gegen eine nachgebaute Seite: Verbindung per CDP (wie mit
 * deinem Chrome), Chatliste, Snap öffnen, lesen, tippen, senden, .md schreiben.
 * Braucht einen lokalen Chromium (CHROME_PATH), sonst wird übersprungen.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { handleChat } from "../src/bot.js";
import { ChatStore } from "../src/memory/chatStore.js";
import type { Responder } from "../src/reply/responder.js";
import { SnapchatClient } from "../src/snapchat/client.js";

const chromePath = process.env.CHROME_PATH ?? "/opt/pw-browsers/chromium";
const fixture = pathToFileURL(resolve("test/fixtures/fake-snapchat.html")).href;

test("kompletter Ablauf über CDP", { skip: !existsSync(chromePath), timeout: 120_000 }, async () => {
  const port = 9333;
  const server = await chromium.launch({ executablePath: chromePath, args: [`--remote-debugging-port=${port}`] });
  try {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = await browser.contexts()[0].newPage();
    await page.goto(fixture);
    const sc = new SnapchatClient(page);
    await sc.ready(5000);

    const chats = await sc.listChats();
    assert.deepEqual(chats.map((c) => [c.name, c.hasNewChat, c.hasNewSnap]), [
      ["Max", true, false],
      ["Lisa", false, true],
      ["Tom", false, false],
    ]);

    await sc.viewSnap("Lisa");
    assert.equal(await page.locator('[role="dialog"]').count(), 0, "Snap wurde wieder geschlossen");

    // Chat beantworten, mit festem Responder
    const store = new ChatStore(mkdtempSync(join(tmpdir(), "snaper-e2e-")));
    const seen: string[] = [];
    const responder: Responder = {
      async reply({ incoming }) {
        seen.push(...incoming.map((m) => m.text));
        return "nix besonderes\n\nund du? 😄";
      },
    };
    const t0 = Date.now();
    await handleChat(sc, store, responder, "Max");
    const took = Date.now() - t0;

    assert.deepEqual(seen, ["hey", "was machst du heute?"]);
    assert.deepEqual(await page.evaluate(() => (window as any).sent), [
      ["Max", "nix besonderes"],
      ["Max", "und du? 😄"],
    ]);
    assert.ok(took > 4000, `soll nicht sofort antworten (${took} ms)`);

    const md = readFileSync(store.path("Max"), "utf8");
    assert.match(md, /· Max: was machst du heute\?/);
    assert.match(md, /· Ich: und du\? 😄/);

    // Zweiter Durchlauf: nichts Neues → keine Antwort
    seen.length = 0;
    await handleChat(sc, store, responder, "Max");
    assert.equal(seen.length, 0);
    await browser.close();
  } finally {
    await server.close();
  }
});
