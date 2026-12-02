import assert from "node:assert/strict";
import { test } from "node:test";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { drawSkillInvocation } from "../skill-mount.ts";

const th = { fg: (_color: string, text: string) => text } as Theme;
const skill = {
  name: "release-notes",
  location: "/skills/release-notes/SKILL.md",
  content: "# Release notes\n\nList user-facing changes.\nGroup them by area.",
};

test("a collapsed skill invocation is one quiet row with its line count", () => {
  const rows = drawSkillInvocation({ th, width: 80, pad: " " }, skill, false, () => assert.fail("collapsed rows don't render the body"));
  assert.deepEqual(rows, ["", " ▸ \u{f00ba} skill: release-notes · 3 lines"]);
});

test("an expanded skill invocation hangs its body on the output rail", () => {
  let bodyWidth = 0;
  const rows = drawSkillInvocation({ th, width: 40, pad: " " }, skill, true, width => {
    bodyWidth = width;
    return ["Release notes", "", "List user-facing changes.", ""];
  });
  assert.equal(bodyWidth, 37);
  assert.deepEqual(rows, ["", " ▾ \u{f00ba} skill: release-notes · 3 lines", " │ Release notes", " │ ", " ╰ List user-facing changes."]);
});
