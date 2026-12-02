import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { sessionRow } from "../layout.ts";
import { mcpHealth } from "../mcp.ts";
import { noRouting, recordRouted, routedLabel, routedModelId, startPrompt } from "../routing.ts";

const theme = { fg: (_color: string, text: string) => text } as unknown as ExtensionContext["ui"]["theme"];

test("routed label names the latest model and the mix when it is not uniform", () => {
  const names: Record<string, string> = { opus: "Claude Opus 5.5", haiku: "Claude Haiku 5" };
  const name = (id: string) => names[id];
  assert.equal(routedLabel("Auto (router)", noRouting, name), "Auto (router)");
  let routing = recordRouted(recordRouted(noRouting, "opus"), "opus");
  assert.equal(routedLabel("Auto (router)", routing, name), "Auto → Opus 5.5");
  routing = recordRouted(routing, "haiku");
  assert.equal(routedLabel("Auto", routing, name), "Auto → Haiku 5 (O2 H1)");
  assert.equal(routedLabel("Auto", startPrompt(routing), name), "Auto → Haiku 5");
  assert.equal(routedModelId({ type: "message_start", message: { model: "opus" } }), "opus");
  assert.equal(routedModelId({ type: "content_block_delta" }), undefined);
});

test("MCP servers without tools are connecting during the grace period, then down", () => {
  const servers = [
    { name: "web-search", key: "web_search" },
    { name: "calendar", key: "calendar" },
  ];
  const pi = { getAllTools: () => [{ name: "mcp__web_search__search" }] } as never;
  assert.deepEqual(mcpHealth(servers, pi, 1000, 15_000), { kind: "connecting", live: 1, total: 2 });
  assert.deepEqual(mcpHealth(servers, pi, 20_000, 15_000), { kind: "down", names: ["calendar"] });
  assert.deepEqual(mcpHealth(servers.slice(0, 1), pi, 20_000, 15_000), { kind: "up" });
});

test("session row drops statuses, then shrinks the cwd, before the left side", () => {
  const row = { left: "Opus 200K High · 12.0%", statuses: "mcp down: calendar", cwd: "/repo/a/b/c/project", branch: "main" };
  const wide = sessionRow(row, 100, theme);
  assert.equal(visibleWidth(wide), 100);
  assert.match(wide, /mcp down: calendar · \/repo\/a\/b\/c\/project · main$/);
  const narrow = sessionRow(row, 50, theme);
  assert.doesNotMatch(narrow, /mcp/);
  assert.match(narrow, /…\/[a-z/]*project · main$/);
  assert.equal(visibleWidth(sessionRow(row, 20, theme)), 20);
});
