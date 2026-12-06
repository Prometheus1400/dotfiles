import assert from "node:assert/strict";
import { test } from "node:test";
import { headline } from "../headline.ts";

test("a bold heading wins over the introductory sentence", () => {
  assert.equal(headline("Some setup.\n\n**Checking the clock**\nLonger reasoning here."), "Checking the clock");
});

test("headlines fall back to the first sentence and remove terminal styling", () => {
  assert.equal(headline("\x1b[31mCheck the clock.\x1b[0m Then run tests."), "Check the clock.");
  assert.equal(headline("Check this\nThen that"), "Check this");
  assert.equal(headline("  One thought without punctuation  "), "One thought without punctuation");
  assert.equal(headline("\n \t"), "");
});
