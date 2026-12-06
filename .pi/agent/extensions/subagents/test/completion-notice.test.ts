import assert from "node:assert/strict";
import { test } from "node:test";
import { initTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth } from "@earendil-works/pi-tui";
import { renderSubagentCompletion } from "../completion-notice.ts";

const id = "a2a46c81-b450-4c94-9841-e738c16dc78b";
const message = (content: string, model?: string) => ({
  role: "custom" as const,
  customType: "subagents-complete",
  display: true,
  timestamp: 0,
  content,
  details: model === undefined ? undefined : { model },
});
const options = (expanded: boolean) => ({ expanded, outputPad: 1, keyText: () => "", keyHint: () => "" });
const theme = { fg: (_color: string, text: string) => text } as Theme;

const notice = message(
  `Subagent done: delegate · Review widget defaults\nRun ID: ${id}\n\nThe defaults match.\n\n- **Four** live runs.`,
  "\x1b[31mSonnet\x1b[0m",
);

test("subagent results collapse to a status row with model metadata but no run ID or result text", () => {
  const row = renderSubagentCompletion(notice, options(false), theme);
  assert.deepEqual(row?.render(80), [" ▸ subagent · done · Sonnet · delegate · Review widget defaults"]);
  const failed = renderSubagentCompletion(
    message(`Subagent failed: reviewer · 検証\x1b[31m\nRun ID: ${id}\n\na failure`),
    options(false),
    theme,
  );
  assert.deepEqual(failed?.render(80), [" ▸ subagent · failed · reviewer · 検証"]);
  const narrow = row?.render(30)[0] ?? "";
  assert.match(narrow, /done · Sonnet/);
  assert.ok(visibleWidth(narrow) <= 30);
  assert.equal(renderSubagentCompletion(message("Unexpected message format"), options(false), theme), undefined);
});

test("expanded results keep the run ID and Markdown body inside a single rail", () => {
  initTheme("dark");
  const row = renderSubagentCompletion(notice, options(true), theme);
  const lines = row?.render(80).map(line => stripTerminalSequences(line).trimEnd());
  assert.equal(lines?.[0], " ▾ subagent · done · Sonnet · delegate · Review widget defaults");
  assert.equal(lines?.[1], ` │ Run ID: ${id}`);
  assert.equal(lines?.[2], " │ The defaults match.");
  assert.equal(lines?.[3], " │");
  assert.match(lines?.at(-1) ?? "", /^ ╰ .*Four live runs\.$/);
  const narrow = row?.render(18) ?? [];
  assert.ok(narrow.length > (lines?.length ?? 0));
  assert.ok(narrow.every(line => visibleWidth(line) <= 18));
  assert.ok(narrow.slice(1, -1).every(line => stripTerminalSequences(line).startsWith(" │ ")));
  assert.ok(stripTerminalSequences(narrow.at(-1) ?? "").startsWith(" ╰ "));
  assert.ok(notice.content.includes("**Four**"));
  assert.doesNotMatch(notice.content, /Sonnet/);
});
