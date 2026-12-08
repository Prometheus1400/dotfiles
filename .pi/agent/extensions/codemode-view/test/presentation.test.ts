import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { type ToolPresentation } from "../../quiet-transcript/api.ts";
import { sharedEvents } from "../../../../tests/fake-pi.ts";
import extension from "../index.ts";

const theme = { fg: (_tone: string, text: string) => text, bold: (text: string) => text } as Theme;

const setup = (): ToolPresentation => {
  const events = sharedEvents();
  extension({ events, on: () => () => {} } as unknown as Parameters<typeof extension>[0]);
  const presentations = new Map<string, ToolPresentation>();
  events.emit("quiet-transcript:v1:tool-presentations", (name: string, presentation: ToolPresentation) =>
    presentations.set(name, presentation),
  );
  const presentation = presentations.get("codemode");
  assert.ok(presentation);
  return presentation;
};

test("Expanded caps the script rows but keeps every nested call", () => {
  const presentation = setup();
  const code = [
    "const alpha = 1;",
    "const bravo = 2;",
    "const charlie = 3;",
    "const delta = 4;",
    "const echo = 5;",
    "const foxtrot = 6;",
  ].join("\n");
  const calls = [
    { name: "read", status: "ok" },
    { name: "grep", status: "ok" },
    { name: "write", status: "error", error: "permission denied" },
  ];
  const rows = presentation.body?.(
    { args: { code }, details: { calls }, status: "ok", output: "" },
    { th: theme, maxRows: 4, view: "expanded" },
  );
  assert.ok(rows);
  const plain = rows.map(row => row.replace(/\x1b\[[0-9;]*m/g, ""));
  assert.match(plain[0]!, /alpha/);
  assert.match(plain[1]!, /bravo/);
  assert.match(plain[2]!, /charlie/);
  assert.match(plain[3]!, /… \+3 more lines/);
  assert.doesNotMatch(plain.slice(0, 4).join("\n"), /delta|echo|foxtrot/);
  assert.ok(plain.findIndex(row => row.includes("read")) > 3);
  assert.ok(plain.findIndex(row => row.includes("grep")) > 3);
  assert.ok(plain.findIndex(row => row.includes("write")) > 3);
});

test("nested metadata includes actual names and error status details", () => {
  const presentation = setup();
  assert.deepEqual(
    presentation.nested?.({
      calls: [
        { name: "read_file", status: "ok" },
        { name: "write_file", status: "error", error: "permission denied" },
        { name: "cancelled_tool", status: "cancelled" },
      ],
    }),
    [
      { name: "read_file", status: "ok" },
      { name: "write_file", status: "error", error: "permission denied" },
      { name: "cancelled_tool", status: "cancelled" },
    ],
  );
});

test("nested MCP calls read mcp::server::tool", () => {
  const rows = setup().body?.(
    {
      args: { code: "x" },
      details: { calls: [{ name: "mcp__files__read_file", status: "ok" }] },
      status: "ok",
      output: "",
    },
    { th: theme, maxRows: 4, view: "expanded" },
  );
  assert.ok(rows?.some(row => row.includes("mcp::files::read_file")));
});
