import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { renderPrStatus, type PrStatusDetails } from "../agent/extensions/session-prs/status-notice.ts";

const theme = { fg: (_color: string, text: string) => text } as Theme;
const url = "https://github.com/acme/dots/pull/19";
const render = (details: Partial<PrStatusDetails> = {}, expanded = false) =>
  renderPrStatus(
    {
      role: "custom",
      customType: "session-prs.status.v1",
      display: true,
      timestamp: 0,
      content: "acme/dots#19 was merged.",
      details: { url, event: "merged", title: "Pi: codemode view", ...details },
    },
    { expanded, outputPad: 1, keyText: () => "", keyHint: () => "" },
    theme,
  )?.render(80);

test("PR status renders as a quiet notice heading", () => {
  assert.deepEqual(render(), [" ▸ pr · merged · acme/dots#19 · Pi: codemode view"]);
  assert.deepEqual(render({}, true), [" ▾ pr · merged · acme/dots#19 · Pi: codemode view", ` ╰ ${url}`]);
  assert.deepEqual(render({ event: "closed", title: undefined }), [" ▸ pr · closed · acme/dots#19"]);
});

test("PR status without valid details falls back to the default renderer", () => {
  assert.equal(render({ url: "not a url" }), undefined);
});
