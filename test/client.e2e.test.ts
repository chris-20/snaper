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
  // zufällig: parallele Testläufe (z. B. aus einem anderen Terminal) würden sich sonst gegenseitig den Browser schließen
  const port = 9333 + Math.floor(Math.random() * 600);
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
    assert.equal(await page.locator('ul[id^="cv-"]').count(), 0, "noch kein Chat geöffnet");
    assert.ok(state.queued().every((q) => new Date(q.dueAt) > new Date()), "Antwort liegt in der Zukunft");

    // 2) Max beantworten: einmal ins Feld klicken, die zweite Nachricht direkt weitertippen
    await bot.handle("Max");
    assert.equal(await page.evaluate(() => (window as any).inputClicks), 1, "kein zweiter Klick ins schon aktive Feld");
    assert.deepEqual(d.responder.calls[0].incoming.map((m) => m.text), ["hey", "was machst du heute?"]);
    assert.deepEqual(await page.evaluate(() => (window as any).sent), [
      ["Max", "nix besonderes"],
      ["Max", "und du? 😄"],
    ]);
    const md = readFileSync(d.store.path("Max"), "utf8");
    assert.match(md, /· Max: was machst du heute\?/);
    assert.match(md, /· Ich: und du\? 😄/);
    assert.match(md, /- Phase: 2/);

    // 3) Lisa: Snap lädt langsam (wie echt), wird trotzdem angesehen, dann geantwortet
    await page.evaluate(() => ((window as any).openDelay = 2500));
    await bot.handle("Lisa");
    await page.evaluate(() => ((window as any).openDelay = 0));
    assert.equal(await page.locator('[aria-label="Medieninhalt"]').count(), 0, "Snap wieder geschlossen");
    assert.equal(await page.getByText("Klicke zum Ansehen").count(), 0, "Snap gilt als angesehen");
    assert.deepEqual(d.responder.calls[1].incoming.map((m) => m.text), ["schau mal", "[hat dir einen Snap geschickt]"]);
    assert.equal(d.responder.calls[1].incoming[1].media?.result?.images.length, 1, "Snap-Inhalt ohne Bildschirmfoto aus der Seite geholt");

    // 4) Max nochmal: nichts Neues → keine weitere Antwort
    await bot.handle("Max");
    assert.equal(d.responder.calls.length, 2);

    // 5) nach jedem handle ist der Chat wieder zu (Mensch geht raus)
    assert.equal(await page.locator('ul[id^="cv-"]').count(), 0, "Chat nach handle geschlossen");
    const closes = await page.evaluate(() => (window as any).closes);
    assert.equal(closes, 3, "Max, Lisa, Max je einmal verlassen");

    // 6) schon offener Chat wird nicht weggeklickt (sonst flackert Snapchat: zu → Kamera → auf)
    await sc.openChat("Max");
    await sc.openChat("Max");
    assert.equal(await page.evaluate(() => (window as any).closes), closes);
    await sc.closeChat("Max");

    // 6b) Chat lädt langsam: abwarten statt nochmal klicken (sonst zu → Kamera → auf)
    await page.evaluate(() => ((window as any).openDelay = 2500));
    const before = await page.evaluate(() => (window as any).closes);
    await sc.openChat("Max");
    assert.equal(await page.evaluate(() => (window as any).closes), before, "nicht weggeklickt");
    assert.equal(await page.locator('[role="textbox"]').count(), 1, "Chat ist offen");
    await page.evaluate(() => ((window as any).openDelay = 0));
    await sc.closeChat("Max");

    // 7) live hin und her: nach dem Senden im Chat bleiben, neue Nachricht direkt beantworten, dann raus
    state.markSent("Tom");
    const tomSent = () => page.evaluate(() => (window as any).sent.filter((s: string[]) => s[0] === "Tom").length);
    const running = bot.handle("Tom");
    while ((await tomSent()) < 1) await new Promise((r) => setTimeout(r, 200));
    assert.equal(await page.locator('ul[id^="cv-"]').count(), 1, "bleibt nach dem Senden im Chat");
    // …und Snapchat meldet zwischendurch „Du bist nicht mehr anwesend.“ (Verlauf unsichtbar) → wegklicken, trotzdem lesen
    await page.evaluate(() => ((window as any).receive("und jetzt?"), (window as any).goAbsent()));
    await running;
    assert.equal(await tomSent(), 2, "Antwort auf die Nachricht im offenen Chat");
    assert.equal(d.responder.calls.at(-1)!.incoming.map((m) => m.text).join(), "und jetzt?");
    assert.equal(await page.locator('ul[id^="cv-"]').count(), 0, "danach Chat verlassen");

    // 7c) Nachrichten ohne Text als Platzhalter; Senden, das Snapchat als fehlgeschlagen meldet, ist ein Fehler
    await sc.openChat("Tom");
    await page.evaluate(() => ((window as any).receive("<audio controls></audio>"), (window as any).receive('<img alt="">')));
    assert.deepEqual((await sc.readMessages()).slice(-2).map(({ from, text }) => ({ from, text })), [
      { from: "Tom", text: "[Sprachnachricht]" },
      { from: "Tom", text: "[Bild]" },
    ]);
    await page.evaluate(() => ((window as any).failNext = true));
    await assert.rejects(sc.sendMessage("geht nicht"), /fehlgeschlagen/);
    await sc.closeChat("Tom");

    // 7b) erste Tasten gehen verloren → nicht halb senden, sondern neu tippen
    await sc.openChat("Tom");
    await page.evaluate(() => ((window as any).dropKeys = 4));
    await sc.sendMessage("was machst du da");
    assert.deepEqual((await page.evaluate(() => (window as any).sent)).at(-1), ["Tom", "was machst du da"], "vollständig gesendet");
    await sc.closeChat("Tom");
    d.store.append("Tom", [{ from: "Ich", text: "was machst du da" }]);

    // 7c) Nachricht kam, während der Bot aus war: „Empfangen“ + neuer als unser Stand → genau einmal einplanen
    await page.evaluate(() => (window as any).receiveOffline("Tom", "im bett chillen"));
    await bot.scan();
    assert.ok(state.isQueued("Tom"), "verpasste Nachricht eingeplant");
    state.dequeue("Tom");
    await bot.scan();
    assert.ok(!state.isQueued("Tom"), "derselbe Stand wird nicht nochmal eingeplant");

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
