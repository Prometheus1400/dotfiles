import assert from "node:assert/strict";
import test from "node:test";
import { age, compactCount, duration, elapsed } from "../format.ts";
import { inline, multiline, textOf } from "../text.ts";

test("inline strips escapes, controls, and bidi characters into one trimmed row", () => {
  assert.equal(inline("  \x1b[31mred\x1b[0m\tand\n\u202Eevil\u0007 "), "red and evil");
  assert.equal(inline(42), "");
});

test("multiline keeps line breaks and expands tabs", () => {
  assert.equal(multiline("a\r\nb\rc\td\x07"), "a\nb\nc    d ");
  assert.equal(multiline("\tx", 2), "  x");
});

test("textOf joins only text parts", () => {
  assert.equal(textOf("plain"), "plain");
  assert.equal(
    textOf(
      [
        { type: "text", text: "a" },
        { type: "image", data: "", mimeType: "image/png" },
        { type: "text", text: "b" },
      ],
      " ",
    ),
    "a b",
  );
});

test("formats counts, durations, and ages", () => {
  assert.equal(compactCount(1234), "1.2K");
  assert.equal(compactCount(45_600, 0), "46K");
  assert.equal(duration(400), "0.4s");
  assert.equal(duration(400, { subsecond: "ms" }), "400ms");
  assert.equal(duration(125_000), "2m05s");
  assert.equal(elapsed(3_723_000), "1h 2m");
  assert.equal(elapsed(123_000), "2m 3s");
  assert.equal(age(0, 30_000), "now");
  assert.equal(age(0, 5 * 60_000, { suffix: "ago" }), "5m ago");
  assert.equal(age(0, 3 * 86_400_000), "3d");
});
