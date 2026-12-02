import assert from "node:assert/strict";
import test from "node:test";
import { decodeSection } from "../../lib/settings.ts";
import { settings } from "../settings.ts";

test("mdViewer decodes its configured values and defaults", () => {
  assert.deepEqual(decodeSection(settings, {}).value, {
    mode: "image",
    style: "classic",
    zoomPercent: 100,
    maxColumns: 104,
    watchIntervalMs: 350,
  });

  const configured = decodeSection(settings, {
    mdViewer: { mode: "text", style: "paper", zoomPercent: 150, maxColumns: 90, watchIntervalMs: 700 },
  });
  assert.deepEqual(configured.value, {
    mode: "text",
    style: "paper",
    zoomPercent: 150,
    maxColumns: 90,
    watchIntervalMs: 700,
  });
  assert.deepEqual(configured.problems, []);
});
