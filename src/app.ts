import { join } from "node:path";
import { config } from "./config.js";
import { ConversationEngine } from "./conversation/engine.js";
import { HookBus } from "./hooks/bus.js";
import { registerBuiltinHooks } from "./hooks/builtin.js";
import { ChatStore } from "./memory/chatStore.js";
import { LESSONS_FILE } from "./memory/lessons.js";
import { ClaudeCodeResponder } from "./reply/claudeCode.js";
import { ManualResponder, type Responder } from "./reply/responder.js";
import { loadSettings, type Settings } from "./settings.js";

/** Baut alle Teile zusammen. Hier tauscht man Module aus. */
export function createApp(opts: { chatsDir?: string; now?: () => Date; settings?: Partial<Settings> } = {}) {
  const settings = { ...loadSettings(), ...opts.settings };
  const store = new ChatStore(opts.chatsDir ?? config.chatsDir);
  const hooks = registerBuiltinHooks(new HookBus(), join(config.stateDir, "events.log"), { mergeChance: settings.mergeChance }).loadShellHooks();
  const responder: Responder =
    settings.responder === "manual" ? new ManualResponder() : new ClaudeCodeResponder({ model: settings.model || undefined });
  const engine = new ConversationEngine({ store, responder, hooks, settings, now: opts.now, lessonsFile: LESSONS_FILE });
  return { settings, store, hooks, responder, engine };
}
