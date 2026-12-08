import { test } from "node:test";
import assert from "node:assert/strict";
import { clampPhase, maxAllowedPhase, nextStatus, violates } from "../src/conversation/phases.js";
import { defaultStatus, type ChatFile, type ChatMessage } from "../src/memory/chatStore.js";
import { defaultSettings as S } from "../src/settings.js";
import { decision } from "./helpers.js";

const now = new Date("2026-12-10T15:00");
const msgs = (n: number, days: number): ChatMessage[] =>
  Array.from({ length: n }, (_, i) => ({ from: "Lena", text: `m${i}`, at: new Date(now.getTime() - (i % days) * 86_400_000) }));
const chat = (history: ChatMessage[], status = {}): ChatFile => ({ name: "Lena", notes: "", history, status: { ...defaultStatus(), ...status } });

test("Kein Treffen am Anfang, egal was die KI will", () => {
  assert.equal(maxAllowedPhase(chat(msgs(5, 1)), S, now), 3);
  assert.equal(maxAllowedPhase(chat(msgs(60, 1)), S, now), 3, "viele Nachrichten, aber nur ein Tag");
  assert.equal(maxAllowedPhase(chat(msgs(40, 6), { phase: 3 }), S, now), 3, "flüchtig bekannt: 40 Nachrichten reichen noch nicht");
  assert.equal(maxAllowedPhase(chat(msgs(60, 6), { phase: 3 }), S, now), 4, "erst andeuten");
  assert.equal(maxAllowedPhase(chat(msgs(60, 6), { phase: 4 }), S, now), 6, "nach Andeuten darf vorgeschlagen werden");
});

test("Absage wird respektiert: Pause, danach nie wieder", () => {
  assert.equal(maxAllowedPhase(chat(msgs(60, 6), { phase: 4, declines: 1, lastDecline: "2026-12-05" }), S, now), 3);
  assert.equal(maxAllowedPhase(chat(msgs(60, 6), { phase: 4, declines: 1, lastDecline: "2026-11-20" }), S, now), 6);
  assert.equal(maxAllowedPhase(chat(msgs(60, 6), { phase: 4, declines: 2, lastDecline: "2026-01-01" }), S, now), 3);
});

test("Phase steigt höchstens um 1 und nie über das Erlaubte", () => {
  assert.equal(clampPhase(1, 5, 6), 2);
  assert.equal(clampPhase(3, 4, 3), 3);
  assert.equal(clampPhase(4, 2, 6), 2, "zurück geht immer");
});

test("Vorschlag zu früh ist ein Regelverstoß", () => {
  assert.match(violates(decision({ proposedMeetup: true }), 3) ?? "", /kein Treffen/i);
  assert.equal(violates(decision({ proposedMeetup: true }), 6), null);
  assert.ok(violates(decision({ messages: [] }), 3));
});

test("Nein → Absage zählt, zurück auf Phase 3", () => {
  const st = nextStatus({ ...defaultStatus(), phase: 5, meetAsks: 1 }, decision({ meetupResponse: "no", phase: 5 }), 6, now);
  assert.equal(st.declines, 1);
  assert.equal(st.lastDecline, "2026-12-10");
  assert.equal(st.phase, 3);
  const yes = nextStatus({ ...defaultStatus(), phase: 5 }, decision({ meetupResponse: "yes", phase: 5 }), 6, now);
  assert.equal(yes.phase, 6);
});
