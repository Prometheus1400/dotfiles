import assert from "node:assert/strict";
import test from "node:test";
import { padEnd, padStart, tailPath, tildePath, underBackground } from "../layout.ts";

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

test("padding adds spaces without truncating", () => {
  assert.equal(padEnd("ab", 4), "ab  ");
  assert.equal(padStart("ab", 4), "  ab");
  assert.equal(padEnd("abcd", 2), "abcd");
});

test("underBackground restores the background after resets", () => {
  assert.equal(underBackground("a\x1b[0mb\x1b[49mc", "<bg>"), "<bg>a\x1b[0m<bg>b<bg>c");
});
