import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeCtx, fakePi } from "../../../../tests/fake-pi.ts";
import { decodeSection, defaults, settingsRows } from "../../lib/settings.ts";
import { composerSettings } from "../config.ts";
import type { Composer } from "../focus.ts";
import composer from "../index.ts";
import { upTarget } from "../keys.ts";

test("composer defaults match the built-in behavior", () => {
  assert.deepEqual(defaults(composerSettings), {
    panel: { enabled: true, shellHints: true },
    recall: { enabled: true, defaultScope: "repo", maxRows: 5, maxPreviewRows: 5, readConcurrency: 4 },
    stash: { enabled: true, shortcut: "ctrl+shift+s", previewColumns: 96 },
    queue: { enabled: true, previewColumns: 100 },
    vimEscape: { enabled: true, chord: "jj", timeoutMs: 250 },
    clear: { enabled: true },
  });
  assert.equal(settingsRows(composerSettings).length, 17);
});

test("invalid composer settings fall back one key at a time", () => {
  const { value, problems } = decodeSection(composerSettings, {
    composer: { stash: { shortcut: "Ctrl+S", previewColumns: 40 }, vimEscape: { chord: "jjj" }, queue: { maxVisibleRows: 0 } },
  });
  assert.equal(value.stash.shortcut, "ctrl+shift+s");
  assert.equal(value.stash.previewColumns, 40);
  assert.equal(value.vimEscape.chord, "jj");
  assert.equal(value.queue.maxVisibleRows, undefined);
  assert.deepEqual(
    problems.map(problem => problem.split(":")[0]),
    ["composer.stash.shortcut", "composer.queue.maxVisibleRows", "composer.vimEscape.chord"],
  );
});

const editor = (text: string, fields: Partial<Composer> = {}): Composer =>
  ({ getText: () => text, setText() {}, handleInput() {}, render: () => [], invalidate() {}, ...fields }) as Composer;

test("↑ on an empty composer goes to the queue first, then recall", () => {
  assert.equal(upTarget(editor(""), 2, true), "queue");
  assert.equal(upTarget(editor(""), 0, true), "recall");
  assert.equal(upTarget(editor(""), 0, false), "editor");
  assert.equal(upTarget(editor("draft"), 2, true), "editor");
  assert.equal(upTarget(editor("", { isShowingAutocomplete: () => true }), 0, true), "editor");
  assert.equal(upTarget(editor("", { focused: false }), 2, true), "editor");
});

test("disabled sub-features register nothing; the stash shortcut is configurable", () => {
  const pi = fakePi({ settings: { composer: { clear: { enabled: false }, stash: { shortcut: "ctrl+alt+x" } } } });
  composer(pi);
  assert.deepEqual(
    pi.commands.map(({ name }) => name),
    ["stash"],
  );
  assert.deepEqual(
    pi.shortcuts.map(([key]) => key),
    ["ctrl+alt+x"],
  );

  const off = fakePi({ settings: { composer: { stash: { enabled: false }, queue: { enabled: false }, vimEscape: { enabled: false } } } });
  composer(off);
  assert.deepEqual(off.shortcuts, []);
  assert.equal(off.handlers.get("input"), undefined);
  assert.equal(off.handlers.get("turn_end"), undefined);
});

test("a configured chord sends Esc and a lone first key is inserted", async () => {
  const pi = fakePi({ settings: { composer: { vimEscape: { chord: "jk", timeoutMs: 1000 } } } });
  composer(pi);
  const focused = editor("");
  const tui = { getFocusedComponent: () => focused, hasOverlay: () => false };
  let listener: ((data: string) => unknown) | undefined;
  const pasted: string[] = [];
  const ctx = fakeCtx({
    mode: "tui",
    hasUI: true,
    isIdle: () => true,
    ui: {
      notify() {},
      setStatus() {},
      getEditorText: () => "",
      setWidget(_key: string, factory: unknown) {
        if (typeof factory === "function") factory(tui, {});
      },
      onTerminalInput(fn: (data: string) => unknown) {
        listener = fn;
        return () => {};
      },
      pasteToEditor: (text: string) => pasted.push(text),
    },
  });
  for (const handler of pi.handlers.get("session_start") ?? []) await handler({}, ctx);
  assert.ok(listener);
  assert.deepEqual(listener("j"), { consume: true });
  assert.deepEqual(listener("k"), { data: "\x1b" });
  assert.deepEqual(listener("j"), { consume: true });
  assert.equal(listener("x"), undefined);
  assert.deepEqual(pasted, ["j"]);
  pi.handlers.get("session_shutdown")?.forEach(handler => handler({}, ctx));
});
