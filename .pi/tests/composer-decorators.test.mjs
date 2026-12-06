import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { onComposerModeReader, publishComposerDecorator } from "../agent/extensions/composer/api.ts";
import { getComposer } from "../agent/extensions/composer/focus.ts";

const makeEditor = text => ({
  text,
  mode: "INSERT",
  getText() {
    return this.text;
  },
  setText(value) {
    this.text = value;
  },
  getModeLabel() {
    return this.mode;
  },
  handleInput(data) {
    this.text += data;
  },
  render() {
    return [this.text];
  },
});

function harness() {
  const bus = new EventEmitter();
  const handlers = new Map();
  let focused;
  let overlay = false;
  let probe;
  const tui = { requestRender() {}, getFocusedComponent: () => focused, hasOverlay: () => overlay };
  const warnings = [];
  const ctx = {
    mode: "tui",
    ui: {
      notify: warning => warnings.push(warning),
      setWidget(_key, factory) {
        probe?.dispose();
        probe = factory?.(tui);
      },
    },
  };
  return {
    tui,
    warnings,
    focus(next, withOverlay = false) {
      focused = next;
      overlay = withOverlay;
    },
    newExtension: () => ({
      on(name, handler) {
        if (!handlers.has(name)) handlers.set(name, []);
        handlers.get(name).push(handler);
      },
      events: {
        emit: (name, data) => bus.emit(name, data),
        on(name, fn) {
          bus.on(name, fn);
          return () => bus.off(name, fn);
        },
      },
    }),
    paint: () => probe?.render(),
    fire(name, mode = "tui") {
      for (const handle of handlers.get(name) ?? []) handle({}, { ...ctx, mode });
    },
    handlers,
  };
}

function decorator(id, order, steps) {
  return {
    id,
    order,
    attach(editor) {
      steps.push(`+${id}`);
      const render = editor.render;
      editor.render = () => [...render.call(editor), id];
      return () => {
        editor.render = render;
        steps.push(`-${id}`);
      };
    },
  };
}

test("composer decorators share a host and compose independently of extension load order", () => {
  const h = harness();
  const steps = [];
  const editor = makeEditor("unchanged draft");
  const render = editor.render;
  let read;
  onComposerModeReader(h.newExtension(), fn => {
    read = fn;
  });
  publishComposerDecorator(h.newExtension(), decorator("outer", 30, steps));
  publishComposerDecorator(h.newExtension(), decorator("inner", 10, steps));
  assert.equal(h.handlers.get("resources_discover").length, 1);
  h.focus(editor);
  h.fire("resources_discover", "rpc");
  assert.deepEqual(steps, []);
  h.fire("resources_discover");
  assert.deepEqual(editor.render(), ["unchanged draft", "inner", "outer"]);
  assert.equal(editor.getText(), "unchanged draft");
  editor.mode = "NORMAL";
  assert.equal(read(), "NORMAL");
  h.paint();
  h.fire("session_shutdown");
  assert.equal(read, undefined);
  assert.equal(editor.render, render);
  assert.deepEqual(steps, ["+inner", "+outer", "-outer", "-inner"]);
});

test("composer waits for focus and restores a replaced editor before decorating the next one", () => {
  const h = harness();
  const steps = [];
  const first = makeEditor("first");
  const second = makeEditor("second");
  const render = first.render;
  publishComposerDecorator(h.newExtension(), decorator("mark", 0, steps));
  h.focus(first, true);
  h.fire("resources_discover");
  assert.equal(getComposer(h.tui), undefined);
  h.paint();
  assert.deepEqual(steps, []);
  h.focus(first);
  h.paint();
  assert.deepEqual(first.render(), ["first", "mark"]);
  h.focus(second);
  h.paint();
  assert.equal(first.render, render);
  assert.deepEqual(second.render(), ["second", "mark"]);
  h.fire("session_shutdown");
  assert.deepEqual(steps, ["+mark", "-mark", "+mark", "-mark"]);
  assert.deepEqual(second.render(), ["second"]);
});
