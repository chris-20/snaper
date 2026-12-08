import { test } from "node:test";
import assert from "node:assert/strict";
import { followUpDue, isAsleep, isBusy, nextAvailable, planReply } from "../src/conversation/schedule.js";
import { defaultSettings as S } from "../src/settings.js";

const seeded = (seed = 7) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const at = (s: string) => new Date(s);
const MIN = 60_000;

test("Schlaf- und Arbeitszeiten", () => {
  assert.ok(isAsleep(at("2026-12-10T02:00"), S));
  assert.ok(isAsleep(at("2026-12-10T23:45"), S));
  assert.ok(!isAsleep(at("2026-12-10T12:00"), S));
  assert.ok(isBusy(at("2026-12-10T10:00"), S), "Do vormittags");
  assert.ok(!isBusy(at("2026-12-12T10:00"), S), "Sa frei");
});

test("Nachts wird erst nach dem Aufwachen geantwortet", () => {
  const d = nextAvailable(at("2026-12-12T03:10"), S, seeded());
  assert.ok(d.getHours() >= 8 && d.getHours() < 10, d.toString());
});

test("Live-Chat: schnelle Antwort, sonst gespiegelt, nie nachts", () => {
  const rng = seeded();
  for (let i = 0; i < 200; i++) {
    const now = at("2026-12-12T15:00");
    const live = planReply({ now, noticedAt: now, lastOutAt: new Date(now.getTime() - 2 * MIN), firstContact: false }, S, rng);
    const cap = live.why === "live" ? 12 * MIN : 60 * MIN;
    assert.ok(live.dueAt.getTime() - now.getTime() <= cap, `${live.why} ≤ ${cap / MIN} Min.`);

    const slow = planReply({ now, noticedAt: now, lastOutAt: new Date(now.getTime() - 90 * MIN), firstContact: false }, S, rng);
    const gap = slow.dueAt.getTime() - now.getTime();
    assert.ok(gap >= 2 * MIN, "nie sofort");

    const night = at("2026-12-12T23:20");
    const n = planReply({ now: night, noticedAt: night, lastOutAt: new Date(night.getTime() - 60 * MIN), firstContact: false }, S, rng);
    assert.ok(!isAsleep(n.dueAt, S), `nicht im Schlaf: ${n.dueAt}`);
  }
});

test("Verteilung wirkt menschlich (nicht immer gleich)", () => {
  const rng = seeded(99);
  const now = at("2026-12-12T13:00");
  const mins = Array.from({ length: 300 }, () =>
    (planReply({ now, noticedAt: now, lastOutAt: new Date(now.getTime() - 30 * MIN), firstContact: false }, S, rng).dueAt.getTime() - now.getTime()) / MIN,
  ).sort((a, b) => a - b);
  const median = mins[150];
  assert.ok(median > 5 && median < 45, `Median ${median}`);
  assert.ok(mins[290] > 60, "manchmal deutlich später");
});

test("Live: meist um 1–2 Min., manchmal kurz weg – nie Sekunden-Takt wie ein Bot", () => {
  const rng = seeded(3);
  const now = at("2026-12-12T15:00");
  const plans = Array.from({ length: 2000 }, () => planReply({ now, noticedAt: now, lastOutAt: new Date(now.getTime() - 2 * MIN), firstContact: false }, S, rng));
  const d = plans.map((p) => (p.dueAt.getTime() - now.getTime()) / 1000).sort((a, b) => a - b);
  const median = d[d.length >> 1];
  const away = plans.filter((p) => p.why === "live+kurz weg").length / plans.length;
  assert.ok(median > 60 && median < 300, `Median ${median}s`);
  assert.ok(d.filter((x) => x < 20).length / d.length < 0.05, "kaum Antworten unter 20 s");
  assert.ok(away > 0.15 && away < 0.35, `kurz weg: ${away}`);
});

test("Nachhaken: 20–44 Std. nach unserer Nachricht, für denselben Stand immer gleich", () => {
  for (let i = 0; i < 500; i++) {
    const last = new Date(at("2026-12-10T18:00").getTime() + i * 7 * MIN);
    const due = followUpDue(last, S);
    const h = (due.getTime() - last.getTime()) / 3_600_000;
    assert.ok(h >= S.followUpMinH && h <= S.followUpMaxH, `${h} Std.`);
    assert.equal(due.getTime(), followUpDue(last, S).getTime());
  }
});
