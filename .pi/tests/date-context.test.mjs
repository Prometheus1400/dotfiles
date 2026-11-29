import assert from "node:assert/strict";
import { test } from "node:test";
import dateContext from "../agent/extensions/date-context.ts";

const harness = () => {
  const handlers = new Map();
  const messages = [];
  const renderers = new Map();
  const persist = (message) => messages.push({ role: "custom", ...message });
  dateContext({
    on: (event, handler) => handlers.set(event, handler),
    registerMessageRenderer: (type, render) => renderers.set(type, render),
    sendMessage: (message, options) => {
      assert.equal(options.triggerTurn, false);
      persist(message);
    },
  });
  const ctx = { sessionManager: { buildSessionProjection: () => ({ messages }) } };
  const run = () => {
    const result = handlers.get("before_agent_start")({}, ctx);
    if (result) persist(result.message);
    return result;
  };
  return { messages, renderers, run, compact: () => handlers.get("session_compact")({}, ctx) };
};

test("date context follows the local calendar and visible session history", (t) => {
  const originalTZ = process.env.TZ;
  t.after(() => {
    if (originalTZ === undefined) delete process.env.TZ;
    else process.env.TZ = originalTZ;
  });
  process.env.TZ = "America/Chicago";
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-27T05:59:00Z") });
  const h = harness();

  const first = h.run();
  assert.equal(first.message.display, true);
  const render = h.renderers.get(first.message.customType);
  const text = render(first.message, { outputPad: 0 }, { fg: (_color, value) => value });
  assert.deepEqual(text.render(80).map((line) => line.trimEnd()), ["Date context · 2026-11-26 · America/Chicago"]);
  assert.match(first.message.content, /Current local date: 2026-11-26/);
  assert.match(first.message.content, /Timezone: America\/Chicago/);
  assert.equal("systemPrompt" in first, false);
  assert.equal(h.run(), undefined);

  t.mock.timers.setTime(new Date("2026-11-27T06:01:00Z").getTime());
  assert.match(h.run().message.content, /Current local date: 2026-11-27/);
  assert.equal(h.run(), undefined);

  process.env.TZ = "America/New_York";
  assert.match(h.run().message.content, /Timezone: America\/New_York/);

  // Restoring a visible reminder suppresses duplicates even in a new runtime.
  const resumed = harness();
  resumed.messages.push(...h.messages);
  assert.equal(resumed.run(), undefined);

  // Navigating to an older branch refreshes its stale reminder.
  h.messages.splice(1);
  assert.match(h.run().message.content, /Current local date: 2026-11-27/);

  // Compaction that removes the reminder restores it without starting a run.
  h.messages.length = 0;
  h.compact();
  assert.equal(h.messages.length, 1);
  assert.equal(h.messages[0].display, true);
  assert.equal(h.run(), undefined);
  h.compact();
  assert.equal(h.messages.length, 1);

  // A run following compaction also restores context if no reminder survived.
  h.messages.length = 0;
  assert.ok(h.run());
});
