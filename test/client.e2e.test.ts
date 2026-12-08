/**
 * Ende-zu-Ende gegen eine nachgebaute Seite: Verbindung per CDP (wie mit
 * deinem Chrome), Bot plant, öffnet Snap + Chat, liest, tippt, sendet, .md.
 * Braucht Chrome/Chromium (CHROME_PATH, sonst Standardpfade Mac/Linux), sonst wird übersprungen.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";
import { SnapBot } from "../src/bot.js";
import { ConversationEngine } from "../src/conversation/engine.js";
import { StateStore } from "../src/conversation/state.js";
import { SnapchatClient } from "../src/snapchat/client.js";
import { deps } from "./helpers.js";

const chromePath = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/opt/pw-browsers/chromium",
].find((p): p is string => !!p && existsSync(p)) ?? "";
const fixture = pathToFileURL(resolve("test/fixtures/fake-snapchat.html")).href;

test("Bot über CDP: planen, Snap ansehen, Chat beantworten", { skip: !chromePath, timeout: 180_000 }, async () => {
  const port = 9333;
  const server = await chromium.launch({ executablePath: chromePath, args: [`--remote-debugging-port=${port}`] });
  try {
    const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const page = await browser.contexts()[0].newPage();
    await page.goto(fixture);
    // keine 10–60-s-Pausen im Test, sonst schwankt die Laufzeit um Minuten
    const sc = new SnapchatClient(page, { longPauseChance: 0 });
    await sc.ready(5000);

    const d = deps(
      [
        { messages: ["nix besonderes", "und du? 😄"], phase: 2 },
        { messages: ["wie süß"], phase: 1 },
        { messages: ["haha ok"], phase: 1 },
        { messages: ["bis später"], phase: 1 },
      ],
      { liveStayMinSec: 6, liveStayMaxSec: 8 },
    );
    const engine = new ConversationEngine(d);
    const state = new StateStore(join(d.dir, "state.json"));
    const bot = new SnapBot(sc, d.store, state, engine, d.hooks, d.settings);

    // 0) schmales Fenster: Liste zeigt nur Avatare, Name/Status trotzdem lesbar
    await page.evaluate(() => document.body.classList.add("narrow"));
    const narrow = await sc.listChats();
    assert.deepEqual(narrow.filter((c) => c.hasNewChat || c.hasNewSnap).map((c) => c.name), ["Max", "Lisa"]);
    assert.equal(narrow.length, 5, "alle Chats erkannt");
    await page.evaluate(() => document.body.classList.remove("narrow"));

    // 1) scan plant nur – öffnet nichts
    await bot.scan();
    assert.deepEqual(state.queued().map((q) => q.chat).sort(), ["Lisa", "Max"]);
    assert.equal(await page.locator('[role="log"]').count(), 0, "noch kein Chat geöffnet");
    assert.ok(state.queued().every((q) => new Date(q.dueAt) > new Date()), "Antwort liegt in der Zukunft");

    // 2) Max beantworten
    await bot.handle("Max");
    assert.deepEqual(d.responder.calls[0].incoming.map((m) => m.text), ["hey", "was machst du heute?"]);
    assert.deepEqual(await page.evaluate(() => (window as any).sent), [
      ["Max", "nix besonderes"],
      ["Max", "und du? 😄"],
    ]);
    const md = readFileSync(d.store.path("Max"), "utf8");
    assert.match(md, /· Max: was machst du heute\?/);
    assert.match(md, /· Ich: und du\? 😄/);
    assert.match(md, /- Phase: 2/);

    // 3) Lisa: Snap wird angesehen, dann geantwortet
    await bot.handle("Lisa");
    assert.equal(await page.locator('[role="dialog"]').count(), 0, "Snap wieder geschlossen");
    assert.deepEqual(d.responder.calls[1].incoming.map((m) => m.text), ["schau mal", "[hat dir einen Snap geschickt]"]);

    // 4) Max nochmal: nichts Neues → keine weitere Antwort
    await bot.handle("Max");
    assert.equal(d.responder.calls.length, 2);

    // 5) nach jedem handle ist der Chat wieder zu (Mensch geht raus)
    assert.equal(await page.locator('[role="log"]').count(), 0, "Chat nach handle geschlossen");
    const closes = await page.evaluate(() => (window as any).closes);
    assert.equal(closes, 3, "Max, Lisa, Max je einmal verlassen");

    // 6) schon offener Chat wird nicht weggeklickt (sonst flackert Snapchat: zu → Kamera → auf)
    await sc.openChat("Max");
    await sc.openChat("Max");
    assert.equal(await page.evaluate(() => (window as any).closes), closes);
    await sc.closeChat("Max");

    // 7) live hin und her: nach dem Senden im Chat bleiben, neue Nachricht direkt beantworten, dann raus
    state.markSent("Tom");
    const tomSent = () => page.evaluate(() => (window as any).sent.filter((s: string[]) => s[0] === "Tom").length);
    const running = bot.handle("Tom");
    while ((await tomSent()) < 1) await new Promise((r) => setTimeout(r, 200));
    assert.equal(await page.locator('[role="log"]').count(), 1, "bleibt nach dem Senden im Chat");
    await page.evaluate(() => (window as any).receive("und jetzt?"));
    await running;
    assert.equal(await tomSent(), 2, "Antwort auf die Nachricht im offenen Chat");
    assert.equal(d.responder.calls.at(-1)!.incoming.map((m) => m.text).join(), "und jetzt?");
    assert.equal(await page.locator('[role="log"]').count(), 0, "danach Chat verlassen");

    // 8) zuhören statt pollen: ruhige Liste → Timeout, geänderte Liste → wach
    assert.equal(await sc.waitForListChange(300), false);
    const woke = sc.waitForListChange(10_000);
    const poke = setInterval(() => page.evaluate(() => (window as any).renderList()).catch(() => {}), 200);
    assert.equal(await woke, true);
    clearInterval(poke);
    await browser.close();
  } finally {
    await server.close();
  }
});
