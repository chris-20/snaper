import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defaultStatus } from "../src/memory/chatStore.js";
import { ClaudeCodeResponder } from "../src/reply/claudeCode.js";
import { userPrompt } from "../src/reply/prompt.js";
import { tmp } from "./helpers.js";

const chat = {
  name: "Lena",
  notes: "- hat einen Hund namens Bruno",
  status: { ...defaultStatus(), phase: 2 },
  history: [
    { from: "Ich", text: "hey", at: new Date("2026-12-10T14:00") },
    { from: "Lena", text: "na", at: new Date("2026-12-10T14:05") },
    { from: "Lena", text: "was geht", at: new Date("2026-12-10T14:05") },
  ],
};
const ctx = { chat, incoming: chat.history.slice(1), maxPhase: 3, now: new Date("2026-12-10T14:20") };

test("Prompt enthält Notizen, Phase, Sperre und markiert Neues", () => {
  const p = userPrompt(ctx);
  assert.match(p, /Bruno/);
  assert.match(p, /Höchste erlaubte Phase gerade: 3 \(Vertiefen\) → KEIN Treffen/);
  assert.match(p, /Lena: was geht   ← neu/);
  assert.doesNotMatch(p, /Ich: hey   ← neu/);
});

test("ruft claude -p sparsam auf und liest structured_output", async () => {
  const dir = tmp();
  const argsFile = join(dir, "args.json");
  const fake = join(dir, "claude");
  writeFileSync(
    fake,
    `#!/usr/bin/env node
let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{
  require("fs").writeFileSync(${JSON.stringify(argsFile)}, JSON.stringify({argv:process.argv.slice(2), stdin:s}));
  console.log(JSON.stringify({is_error:false,result:"",total_cost_usd:0.01,structured_output:{
    lage:"entspannt",action:"reply",messages:["gassi mit bruno?"],phase:2,proposed_meetup:false,meetup_response:"none",meetup:"",notes:"",handoff_reason:""}}));
});`,
  );
  chmodSync(fake, 0o755);

  const d = await new ClaudeCodeResponder({ bin: fake, model: "sonnet" }).decide(ctx);
  assert.deepEqual(d.messages, ["gassi mit bruno?"]);
  assert.equal(d.meetup, undefined);
  assert.equal(d.lage, "entspannt");
  assert.equal(d.notes, undefined, "leere Notizen = unverändert");

  const { argv, stdin } = JSON.parse(readFileSync(argsFile, "utf8"));
  for (const flag of ["-p", "--json-schema", "--system-prompt", "--strict-mcp-config", "--no-session-persistence"]) assert.ok(argv.includes(flag), flag);
  assert.equal(argv[argv.indexOf("--tools") + 1], "", "keine Tools");
  assert.equal(argv[argv.indexOf("--model") + 1], "sonnet");
  assert.match(stdin, /Chat mit: Lena/);
});

test("Fehler von Claude Code wird gemeldet", async () => {
  const dir = tmp();
  const fake = join(dir, "claude");
  writeFileSync(fake, `#!/bin/sh\ncat >/dev/null\necho '{"is_error":true,"result":"Not logged in"}'\n`);
  chmodSync(fake, 0o755);
  await assert.rejects(new ClaudeCodeResponder({ bin: fake }).decide(ctx), /Not logged in/);
});

test("Platzhalter im meetup-Feld sind kein Termin", async () => {
  const { cleanMeetup } = await import("../src/reply/claudeCode.js");
  for (const v of ['""', "", " - ", "keins", "None", "''"]) assert.equal(cleanMeetup(v), undefined, v);
  assert.equal(cleanMeetup('"So 14 Uhr Stadtwald"'), "So 14 Uhr Stadtwald");
});
