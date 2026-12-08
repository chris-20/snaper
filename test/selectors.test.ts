import { test } from "node:test";
import assert from "node:assert/strict";
import { statusText } from "../src/snapchat/selectors.js";

const is = (s: string, k: "newSnap" | "newChat") => statusText[k].some((r) => r.test(s));

test("Status-Texte aus Snapchats Sprachdatei", () => {
  assert.ok(is("Neuer Snap · 3 Min.", "newSnap"));
  assert.ok(is("Neue Chats und Snaps · 1 Min.", "newSnap") && is("Neue Chats und Snaps", "newChat"));
  assert.ok(is("Neue Sprachnachricht · jetzt", "newChat"));
  assert.ok(!is("Neuer Snap auf Handy · 2 Min.", "newSnap"), "im Web nicht ansehbar");
  for (const s of ["Empfangen · 1 Std.", "Geöffnet", "Zugestellt", "Verpasster Anruf", "Max hat auf deinen Chat reagiert"])
    assert.ok(!is(s, "newSnap") && !is(s, "newChat"), s);
});
