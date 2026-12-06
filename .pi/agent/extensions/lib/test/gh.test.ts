import assert from "node:assert/strict";
import test from "node:test";
import { parsePr, prLabel } from "../gh.ts";

test("parses URLs and shorthand", () => {
  assert.deepEqual(parsePr("https://github.com/a/b/pull/12/files?x#y"), {
    url: "https://github.com/a/b/pull/12",
    host: "github.com",
    owner: "a",
    repo: "b",
    number: 12,
  });
  assert.equal(parsePr(" a.b/c-d#3 ")?.url, "https://github.com/a.b/c-d/pull/3");
  assert.equal(prLabel(parsePr("https://ghe.example.com/o/r/pull/9")!), "o/r#9");
});

test("rejects other hosts when restricted, and malformed refs", () => {
  assert.equal(parsePr("https://ghe.example.com/o/r/pull/9", { hosts: "github.com" }), undefined);
  for (const bad of ["http://github.com/a/b/pull/1", "https://github.com/a/b/pull/0", "a/b#", "https://github.com/a/b/issues/1"])
    assert.equal(parsePr(bad), undefined, bad);
});
