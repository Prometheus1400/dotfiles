import assert from "node:assert/strict";
import { test } from "node:test";
import { browserDefaults, readReview, settings } from "../config.ts";
import { decodeSection } from "../../lib/settings.ts";

const pi = (review: unknown) => ({ getSettings: () => ({ review }) });

test("review settings fall back to the served defaults and keep a valid choice", () => {
  assert.deepEqual(browserDefaults(readReview(pi(undefined))), {
    theme: "mocha",
    markdownTheme: "cursor",
    diffMode: "unified",
    wrapLines: true,
    textSize: "normal",
    pollMs: 3000,
    requestTimeoutMs: 15000,
  });
  const chosen = readReview(
    pi({ page: "code", theme: "paper", markdownTheme: "inherit", diffMode: "split", wrapLines: false, textSize: "large", pollMs: 5000 }),
  );
  assert.equal(chosen.page, "code");
  assert.deepEqual(browserDefaults(chosen), {
    theme: "paper",
    markdownTheme: "inherit",
    diffMode: "split",
    wrapLines: false,
    textSize: "large",
    pollMs: 5000,
    requestTimeoutMs: 15000,
  });
});

test("an invalid review value uses its default and names the key", () => {
  const { value, problems } = decodeSection(settings, {
    review: { page: "nope", diffMode: "side", pollMs: 10, requestTimeoutMs: 0, textSize: "huge", extra: true },
  });
  assert.equal(value.page, "markdown");
  assert.equal(value.diffMode, "unified");
  assert.equal(value.pollMs, 3000);
  assert.equal(value.requestTimeoutMs, 15000);
  assert.equal(value.textSize, "normal");
  assert.deepEqual(problems.map(problem => problem.split(":")[0]).sort(), [
    "review.diffMode",
    "review.extra",
    "review.page",
    "review.pollMs",
    "review.requestTimeoutMs",
    "review.textSize",
  ]);
});
