import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fakeCtx, fakePi } from "../../../../tests/fake-pi.ts";
import links from "../index.ts";

const url = "https://docs.google.com/document/d/retry-doc/edit";

test("retries a failed Docs title lookup after its backoff expires", async () => {
  const dir = mkdtempSync(join(tmpdir(), "links-"));
  const originalNow = Date.now;
  let now = 1_000;
  Date.now = () => now;
  let calls = 0;
  const pi = fakePi({ settings: { links: { driveServer: ["drive-mcp"] } } });
  links(pi, {
    cachePath: join(dir, "cache.json"),
    openServer: async () => ({
      async call() {
        calls++;
        if (calls === 1) throw new Error("temporary failure");
        return JSON.stringify({ name: "Recovered title" });
      },
      close() {},
    }),
  });
  const ctx = fakeCtx({ mode: "tui", cwd: dir, ui: { setWidget() {} } });
  const lookup = async () => {
    await pi.emit("input", { text: url }, ctx);
    await new Promise<void>(resolve => setImmediate(resolve));
  };

  try {
    await lookup();
    assert.equal(calls, 1);
    await lookup();
    assert.equal(calls, 1);

    now += 30_000;
    await lookup();
    assert.equal(calls, 2);
    await lookup();
    assert.equal(calls, 2);
  } finally {
    await pi.emit("session_shutdown", {}, ctx);
    Date.now = originalNow;
    rmSync(dir, { recursive: true, force: true });
  }
});
