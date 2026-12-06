import assert from "node:assert/strict";
import test from "node:test";
import { stripTerminalSequences as plain } from "@earendil-works/pi-tui";
import { fitFields, firstFit, padEnd, padStart, spread, tailPath, tildePath, underBackground } from "../layout.ts";

test("tildePath abbreviates the home directory only at a path boundary", () => {
  assert.equal(tildePath("/home/me", "/home/me"), "~");
  assert.equal(tildePath("/home/me/x/y", "/home/me"), "~/x/y");
  assert.equal(tildePath("/home/meow", "/home/me"), "/home/meow");
});

test("tailPath keeps as many trailing segments as fit", () => {
  assert.equal(tailPath("~/src/projects/temp", 40), "~/src/projects/temp");
  assert.equal(tailPath("~/src/projects/temp", 15), "…/projects/temp");
  assert.equal(tailPath("~/src/projects/temp", 6), "…/temp");
  assert.equal(tailPath("~/src/projects/temp", 5), "temp");
  assert.equal(tailPath("~/src/projects/temp", 3), "");
});

test("padding, spreading, and fitting rows", () => {
  assert.equal(padEnd("ab", 4), "ab  ");
  assert.equal(padStart("ab", 4), "  ab");
  assert.equal(padEnd("abcd", 2), "abcd");
  assert.equal(spread("a", "b", 5), "a   b");
  assert.equal(spread("abc", "def", 6), undefined);
  assert.equal(firstFit(["long variant", "short"], 6), "short");
  assert.equal(plain(firstFit(["long variant", "shorter"], 4)), "sho…");
  assert.equal(fitFields(["one", "", "two", "three"], 9, " · "), "one · two");
  assert.equal(plain(fitFields(["toolongfield"], 5, " · ")), "tool…");
});

test("underBackground restores the background after resets", () => {
  assert.equal(underBackground("a\x1b[0mb\x1b[49mc", "<bg>"), "<bg>a\x1b[0m<bg>b<bg>c");
});
