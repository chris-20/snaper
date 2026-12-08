import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Decision } from "../src/conversation/phases.js";
import { HookBus } from "../src/hooks/bus.js";
import { registerBuiltinHooks } from "../src/hooks/builtin.js";
import { ChatStore } from "../src/memory/chatStore.js";
import type { ReplyContext, Responder } from "../src/reply/responder.js";
import { defaultSettings, type Settings } from "../src/settings.js";

export const tmp = (p = "snaper-") => mkdtempSync(join(tmpdir(), p));

export const decision = (d: Partial<Decision> = {}): Decision => ({
  action: "reply",
  messages: ["ok"],
  phase: 1,
  proposedMeetup: false,
  meetupResponse: "none",
  ...d,
});

/** Responder mit vorgegebenen Antworten; merkt sich die Kontexte. */
export class ScriptedResponder implements Responder {
  calls: ReplyContext[] = [];
  constructor(private answers: Partial<Decision>[]) {}
  async decide(ctx: ReplyContext): Promise<Decision> {
    this.calls.push(ctx);
    return decision(this.answers.shift() ?? {});
  }
}

export function deps(answers: Partial<Decision>[], settings: Partial<Settings> = {}) {
  const dir = tmp();
  const store = new ChatStore(join(dir, "chats"));
  const hooks = registerBuiltinHooks(new HookBus(), join(dir, "events.log"));
  const responder = new ScriptedResponder(answers);
  return { dir, store, hooks, responder, settings: { ...defaultSettings, ...settings }, lessonsFile: join(dir, "lernen.md") };
}
