import assert from "node:assert/strict";
import test from "node:test";
import { parseShortstat, parseStatus, stackPosition } from "../git.ts";

test("parseStatus reads branch, upstream counts, and path kinds", () => {
  const out = ["# branch.oid abc", "# branch.head main", "# branch.ab +2 -1", "1 .M x", "2 R. y", "u UU z", "? w", ""].join("\n");
  assert.deepEqual(parseStatus(out), { branch: "main", detached: false, changed: 2, untracked: 1, conflicts: 1, ahead: 2, behind: 1 });
  assert.deepEqual(parseStatus("# branch.head (detached)\n"), { detached: true, changed: 0, untracked: 0, conflicts: 0 });
});

test("parseShortstat tolerates missing counts", () => {
  assert.deepEqual(parseShortstat(" 1 file changed, 3 insertions(+)"), { added: 3, removed: 0 });
});

test("stackPosition walks ancestors to trunk and an unbranched chain of descendants", () => {
  const state = {
    main: { trunk: true },
    a: { parents: [{ ref: "main" }] },
    b: { parents: [{ ref: "a" }], needs_restack: true },
    c: { parents: [{ ref: "b" }] },
  };
  assert.deepEqual(stackPosition(state, "b"), { at: 2, of: 3, restack: true });
  assert.equal(stackPosition(state, "main"), undefined);
});
