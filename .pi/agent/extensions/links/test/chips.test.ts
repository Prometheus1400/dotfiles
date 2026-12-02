import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPreview, defaultChipOptions, findChips, renderChips } from "../chips.ts";

const pr = "https://github.com/owner/repo/pull/42";
const prLabel = "\u{f0402} PR · owner/repo#42";
const slack = "https://workspace.slack.com/archives/C12345678/p1712345678901234?thread_ts=1712345678.901234";
const jenkins = "https://ci.example.com/job/folder/job/main/42/";

test("bare link chips preserve punctuation, query strings, and fragments", () => {
  const url = `${pr}/files?w=1#diff-a`;
  assert.equal(
    renderChips(`See (${url}), then ${url}.`, () => undefined),
    `See ([${prLabel}](${url})), then [${prLabel}](${url}).`,
  );
  const transformed = renderChips(`${slack} ${jenkins}`, () => undefined, { ...defaultChipOptions, jenkinsHosts: ["ci.example.com"] });
  assert.ok(transformed.includes(`Slack · Channel thread](${slack})`));
  assert.ok(transformed.includes(`](${jenkins})`));
  assert.doesNotMatch(transformed, /built|passed|running/i);
});

test("leaves already labeled links, code spans, and unsupported hosts alone", () => {
  const text = `[review](${pr}) and \`${pr}\`\n\n\`\`\`\n${pr}\n\`\`\`\nhttps://github.com.evil/owner/repo/pull/42 https://github.com:444/owner/repo/pull/42`;
  assert.equal(
    renderChips(text, () => undefined),
    text,
  );
  assert.deepEqual(findChips(text), []);
});

test("deduplicates canonical PR targets and validates title responses", () => {
  const [chip, ...extra] = findChips(`${pr} ${pr}/files ${pr.toUpperCase().replace("HTTPS://", "https://").replace("/PULL/", "/pull/")}`);
  assert.deepEqual(extra, []);
  assert.ok(chip);
  assert.equal(chip.lookup?.kind, "pr");
  assert.equal(chip.lookup?.read(JSON.stringify({ url: pr, title: "Fix tests", state: "MERGED" })), "Fix tests");
  assert.equal(chip.lookup?.read(JSON.stringify({ url: `${pr}1`, title: "Wrong PR" })), undefined);
});

test("cleans control characters and escapes markup in titles", () => {
  const preview = cleanPreview("\u202eFix [tests] *now*\n\x1b");
  assert.equal(
    renderChips(pr, () => preview),
    `[${prLabel} · Fix \\[tests\\] \\*now\\*](${pr})`,
  );
});
