import assert from "node:assert/strict";
import { test } from "node:test";
import imageChips from "../agent/extensions/image-chips/index.ts";

test("a reload ignores state stashed by an older image-chips version", () => {
  const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
  const pi = {
    on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(name, handler),
    registerMarkdownTransformer() {},
    events: { on() {}, emit() {} },
    getSettings: () => ({}),
  };
  imageChips(pi as never);
  const key = Symbol.for("kaleb.image-chips.reload");
  const runtime = globalThis as Record<symbol, unknown>;
  runtime[key] = { sessionId: "s1", chips: {} };
  const ctx = { mode: "rpc", hasUI: false, sessionManager: { getSessionId: () => "s1" } };
  assert.doesNotThrow(() => handlers.get("session_start")?.({ reason: "reload" }, ctx));
  assert.equal(runtime[key], undefined);
  handlers.get("session_shutdown")?.({ reason: "quit" }, ctx);
});
