import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const { loadExtensions } = await import(
  new URL("./core/extensions/loader.js", import.meta.resolve("@earendil-works/pi-coding-agent"))
);

test("quiet transcript loads before the extension runtime is bound", async () => {
  const extensionPath = fileURLToPath(new URL("../agent/extensions/quiet-transcript.ts", import.meta.url));
  const { extensions, errors } = await loadExtensions([extensionPath], process.cwd());
  assert.deepEqual(errors, []);
  assert.equal(extensions.length, 1);
  assert.ok(extensions[0].commands.has("tool-view"));
  assert.ok(extensions[0].handlers.has("session_start"));
});
