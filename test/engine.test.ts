import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { readLessons } from "../src/memory/lessons.js";
import { join } from "node:path";
import { ConversationEngine } from "../src/conversation/engine.js";
import { HookBus } from "../src/hooks/bus.js";
import { humanize, mergeMessages } from "../src/hooks/builtin.js";
import { deps, tmp } from "./helpers.js";

const lena = (text: string) => [{ from: "Lena", text }];

test("Normale Antwort: senden, speichern, Notizen ergänzen", async () => {
  const d = deps([{ messages: ["haha nice — und du?"], phase: 2, lage: "erzählt vom Hund, locker", notes: "### Person\n- hat einen Hund namens Bruno" }]);
  const sent: string[][] = [];
  const out = await new ConversationEngine(d).handle("Lena", lena("war mit bruno draußen"), async (m) => void sent.push(m));
  assert.equal(out.status, "sent");
  assert.deepEqual(sent, [["haha nice - und du?"]], "Gedankenstrich wurde geglättet");
  const c = d.store.load("Lena");
  assert.equal(c.status.phase, 2);
  assert.match(c.notes, /Bruno/);
  assert.equal(c.history.at(-1)?.text, "haha nice - und du?");
});

test("Zu früher Treffen-Vorschlag → Korrektur, notfalls gar nichts senden", async () => {
  const d = deps([{ proposedMeetup: true, phase: 5 }, { proposedMeetup: true, phase: 5 }]);
  const out = await new ConversationEngine(d).handle("Lena", lena("hi"), async () => assert.fail("darf nicht senden"));
  assert.equal(out.status, "wait");
  assert.equal(d.responder.calls.length, 2);
  assert.match(d.responder.calls[1].correction ?? "", /kein Treffen/i);
  assert.equal(d.store.load("Lena").status.meetAsks, 0);
});

test("Konkreter Termin → Handoff + Pause, nichts gesendet", async () => {
  const d = deps([{ messages: ["passt, sa 15 uhr am weiher"], meetup: "Sa 15 Uhr Aachener Weiher", meetupResponse: "yes" }]);
  d.store.updateStatus("Lena", { phase: 6 });
  const out = await new ConversationEngine(d).handle("Lena", lena("samstag 15 uhr?"), async () => assert.fail());
  assert.equal(out.status, "handoff");
  assert.match(out.reason ?? "", /Treffen bestätigen/);
  assert.equal(d.store.load("Lena").status.paused, true);

  // pausiert: nächste Nachricht wird nur gespeichert
  const again = await new ConversationEngine(d).handle("Lena", lena("??"), async () => assert.fail());
  assert.equal(again.status, "paused");
  assert.equal(d.responder.calls.length, 1);
});

test("KI-Formulierung wird blockiert → Handoff", async () => {
  const d = deps([{ messages: ["Als KI kann ich das nicht beurteilen"] }]);
  const out = await new ConversationEngine(d).handle("Lena", lena("bist du echt?"), async () => assert.fail());
  assert.equal(out.status, "handoff");
});

test("Eigene TS-Hooks und Shell-Hooks (ersetzen + blocken)", async () => {
  const dir = tmp();
  const replacer = join(dir, "upper.mjs");
  writeFileSync(replacer, `let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const p=JSON.parse(s);console.log(JSON.stringify({messages:p.messages.map(m=>m.toUpperCase())}))})`);
  const blocker = join(dir, "block.sh");
  writeFileSync(blocker, `#!/bin/sh\necho "nicht heute" >&2\nexit 2\n`);
  chmodSync(blocker, 0o755);
  const hooksFile = join(dir, "hooks.json");

  writeFileSync(hooksFile, JSON.stringify({ "before:send": [{ command: `node ${replacer}` }] }));
  const d = deps([{ messages: ["hey"] }]);
  d.hooks.loadShellHooks(hooksFile);
  const seen: string[] = [];
  d.hooks.on("sent", (p) => void seen.push(...(p.messages as string[])));
  await new ConversationEngine(d).handle("Lena", lena("hi"), async () => {});
  assert.deepEqual(seen, ["HEY"]);

  writeFileSync(hooksFile, JSON.stringify({ decision: [{ command: blocker }] }));
  const d2 = deps([{ messages: ["hey"] }]);
  d2.hooks.loadShellHooks(hooksFile);
  const out = await new ConversationEngine(d2).handle("Lena", lena("hi"), async () => assert.fail());
  assert.equal(out.status, "wait");
  assert.equal(out.reason, "nicht heute");
});

test("Kaputter Hook bricht nichts", async () => {
  const bus = new HookBus().on("sent", () => {
    throw new Error("boom");
  });
  assert.deepEqual(await bus.emit("sent", "x", { messages: [] }), {});
});

test("humanize", () => {
  assert.equal(humanize("na klar — gern…  „ok“"), 'na klar - gern... "ok"');
});

test("Nachrichten zusammenfassen", () => {
  assert.deepEqual(mergeMessages(["oh nice", "wo warst du"]), ["oh nice, wo warst du"]);
  assert.deepEqual(mergeMessages(["haha 😂", "und du?"]), ["haha 😂 und du?"]);
  assert.deepEqual(mergeMessages(["ok"]), ["ok"]);
});

test("Claude-Fehler: Verlauf bleibt unverändert, zweiter Versuch sieht die Nachricht noch als neu", async () => {
  const d = deps([{ messages: ["hey :)"] }]);
  const engine = new ConversationEngine(d);
  const real = d.responder.decide.bind(d.responder);
  d.responder.decide = async () => { throw new Error("Zeitüberschreitung"); };
  await assert.rejects(engine.handle("Lena", lena("hi"), async () => assert.fail()), /Zeitüberschreitung/);
  assert.equal(d.store.load("Lena").history.length, 0, "nichts als gelesen gespeichert");

  d.responder.decide = real;
  const sent: string[][] = [];
  const out = await engine.handle("Lena", lena("hi"), async (m) => void sent.push(m));
  assert.equal(out.status, "sent");
  assert.deepEqual(sent, [["hey :)"]]);
  assert.deepEqual(d.store.load("Lena").history.map((m) => m.text), ["hi", "hey :)"]);
});

test("Lehre landet einmal in lernen.md und im nächsten Systemprompt", async () => {
  const d = deps([
    { messages: ["haha"], lernen: "Ungewöhnliche Fragen zu Essen laufen gut" },
    { messages: ["ok"], lernen: "ungewöhnliche fragen zu essen laufen gut" },
  ]);
  const e = new ConversationEngine(d);
  await e.handle("Lena (2)", lena("pizza mit ananas ist top"), async () => {});
  await e.handle("Lena (2)", lena("echt jetzt"), async () => {});
  const text = readFileSync(d.lessonsFile, "utf8");
  assert.equal(text.match(/essen laufen gut/gi)?.length, 1, "keine Doppelten");
  assert.match(text, /^- \d{4}-\d{2}-\d{2} \(Lena\): Ungewöhnliche Fragen/m, "Name ohne (2)");
  assert.match(readLessons(d.lessonsFile), /Essen laufen gut/);
});

test("Nachhaken: einmal, mit Hinweis an Claude; danach nicht nochmal", async () => {
  const d = deps([{ messages: ["btw wie lief die prüfung?"] }]);
  d.store.append("Lena", [{ from: "Lena", text: "morgen prüfung 😬" }, { from: "Ich", text: "viel glück!" }]);
  const sent: string[][] = [];
  const e = new ConversationEngine(d);
  const out = await e.handle("Lena", [], async (m) => void sent.push(m), { followUpHours: 26 });
  assert.equal(out.status, "sent");
  assert.equal(d.responder.calls[0].followUpHours, 26);
  assert.deepEqual(sent, [["btw wie lief die prüfung?"]]);
  assert.ok(d.store.load("Lena").status.followedUp, "Nachhaken vermerkt");
});

test("Nachhaken entfällt, wenn die Person zuletzt geschrieben hat", async () => {
  const d = deps([{ messages: ["x"] }]);
  d.store.append("Lena", [{ from: "Ich", text: "und du?" }, { from: "Lena", text: "gut" }]);
  const out = await new ConversationEngine(d).handle("Lena", [], async () => assert.fail(), { followUpHours: 30 });
  assert.equal(out.status, "nothing-new");
  assert.equal(d.responder.calls.length, 0);
});
