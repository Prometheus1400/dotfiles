import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { describeAcpNudge, renderAcpNudge } from "../acp-nudge.ts";

const th = { fg: (_color: string, text: string) => text } as Theme;
const entry = (text: unknown) =>
  ({ type: "custom", customType: "acp-nudge", data: { text }, id: "e1", parentId: null, timestamp: "" }) as never;

test("ACP nudge records read as notice fields", () => {
  assert.deepEqual(describeAcpNudge("[ACP nudge] 41% · T1 · top range m00012–m00090"), {
    status: "nudge",
    tone: "warning",
    fields: ["41% of input budget", "T1"],
    details: ["top range m00012–m00090"],
  });
  assert.deepEqual(describeAcpNudge("[ACP nudge] EMERGENCY 93% · T3"), {
    status: "emergency nudge",
    tone: "error",
    fields: ["93% of input budget", "T3"],
  });
  assert.deepEqual(describeAcpNudge("something else"), { status: "nudge", tone: "warning", fields: ["something else"] });
});

test("an ACP nudge entry renders as one notice row", () => {
  const row = renderAcpNudge(entry("[ACP nudge] 41% · T1"), { expanded: false } as never, th);
  assert.deepEqual(row?.render(80), [" ▸ acp · nudge · 41% of input budget · T1"]);
  const expanded = renderAcpNudge(entry("[ACP nudge] 41% · T1 · top range m1–m9"), { expanded: true } as never, th);
  assert.deepEqual(expanded?.render(80), [" ▾ acp · nudge · 41% of input budget · T1", " ╰ top range m1–m9"]);
  assert.equal(renderAcpNudge(entry(""), { expanded: false } as never, th), undefined);
});
