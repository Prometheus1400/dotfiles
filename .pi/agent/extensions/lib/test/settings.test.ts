import assert from "node:assert/strict";
import test from "node:test";
import { decodeSection, flag, group, int, oneOf, section, settingsRows } from "../settings.ts";

const demo = section(
  "demo",
  group({
    enabled: flag(true, "Show it"),
    rows: int(5, "Rows shown", { min: 1, max: 20 }),
    mode: oneOf(["a", "b"], "a", "Mode"),
    nested: group({ depth: int(2, "Depth", { min: 0 }) }),
  }),
);

test("missing sections and values take their defaults", () => {
  assert.deepEqual(decodeSection(demo, {}), { value: { enabled: true, rows: 5, mode: "a", nested: { depth: 2 } }, problems: [] });
});

test("valid values are kept", () => {
  const { value, problems } = decodeSection(demo, { demo: { enabled: false, rows: 9, mode: "b", nested: { depth: 0 } } });
  assert.deepEqual(value, { enabled: false, rows: 9, mode: "b", nested: { depth: 0 } });
  assert.deepEqual(problems, []);
});

test("invalid values fall back to the default per key and are reported", () => {
  const { value, problems } = decodeSection(demo, { demo: { enabled: "no", rows: 1.5, mode: "c", nested: [], extra: 1 } });
  assert.deepEqual(value, { enabled: true, rows: 5, mode: "a", nested: { depth: 2 } });
  assert.deepEqual(
    problems.map(p => p.split(":")[0]),
    ["demo.extra", "demo.enabled", "demo.rows", "demo.mode", "demo.nested"],
  );
});

test("out of range numbers are rejected", () => {
  assert.equal(decodeSection(demo, { demo: { rows: 50 } }).value.rows, 5);
});

test("settingsRows documents every leaf", () => {
  assert.deepEqual(settingsRows(demo), [
    "| `demo.enabled` | `true` | Show it |",
    "| `demo.rows` | `5` | Rows shown |",
    '| `demo.mode` | `"a"` | Mode |',
    "| `demo.nested.depth` | `2` | Depth |",
  ]);
});
