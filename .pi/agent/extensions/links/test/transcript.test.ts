import assert from "node:assert/strict";
import { test } from "node:test";
import { UserMessageComponent, getMarkdownTheme, initTheme } from "@earendil-works/pi-coding-agent";
import { paintHyperlinks, installUserMessageLinks } from "../transcript.ts";

const start = (url: string) => `\x1b]8;;${url}\x1b\\`;
const end = "\x1b]8;;\x1b\\";

test("style changes inside a hyperlink re-open the link color", () => {
  const line = `<t>see ${start("https://x.io")}<L>\x1b[1m<C>https://x.io\x1b[39m\x1b[22m and more\x1b[39m${end}\x1b[1m after`;
  const [painted] = paintHyperlinks([line], "<L>");
  assert.equal(
    painted,
    `<t>see ${start("https://x.io")}<L><L>\x1b[1m<L><C>https://x.io\x1b[39m\x1b[22m<L> and more\x1b[39m${end}\x1b[1m after`,
  );
});

test("a hyperlink wrapped onto the next row stays painted there", () => {
  const painted = paintHyperlinks([`a ${start("u")}\x1b[33mhttps://lo`, `\x1b[33mng/path${end} b`, "plain \x1b[33mtext"], "<L>");
  assert.deepEqual(painted, [`a ${start("u")}<L>\x1b[33m<L>https://lo`, `<L>\x1b[33m<L>ng/path${end} b`, "plain \x1b[33mtext"]);
});

test("sent user messages show links in the link color", () => {
  initTheme("dark", false);
  installUserMessageLinks();
  installUserMessageLinks();
  const theme = (globalThis as Record<symbol, { getFgAnsi(c: string): string } | undefined>)[
    Symbol.for("@earendil-works/pi-coding-agent:theme")
  ];
  assert.ok(theme);
  const link = theme.getFgAnsi("mdLink");
  const lines = new UserMessageComponent("see https://github.com/a/b/pull/1 ok", getMarkdownTheme()).render(80);
  const row = lines.find(l => l.includes("https://github.com/a/b/pull/1"))!;
  const before = row.slice(0, row.indexOf("https://github.com/a/b/pull/1", row.indexOf("\x1b\\")));
  const lastFg = before.match(/\x1b\[(?:3[0-9]|38;[0-9;]+)m/g)!.at(-1);
  assert.equal(lastFg, link);
});
