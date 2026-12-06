import assert from "node:assert/strict";
import { test } from "node:test";
import { allProviders, chipFor, defaultChipOptions, findChips, providers, renderChips, type ChipOptions } from "../chips.ts";
import type { Providers } from "../config.ts";

const doc = "https://docs.google.com/document/d/doc-id/edit";
const pr = "https://github.com/owner/repo/pull/7";
const slack = "https://acme.slack.com/archives/C0123456789/p1234567890123456";
const jenkins = "https://ci.example.com/job/Job/3/";
const withProviders = (providers: Providers): ChipOptions => ({ ...defaultChipOptions, providers, jenkinsHosts: ["ci.example.com"] });
const all = withProviders(allProviders);
const only = (id: keyof Providers): ChipOptions => withProviders({ docs: false, slack: false, jenkins: false, prs: false, [id]: true });

test("every provider id has a settings toggle and appears once", () => {
  assert.deepEqual(providers.map(({ id }) => id).sort(), Object.keys(allProviders).sort());
});

test("each URL goes to the provider that recognizes it", () => {
  assert.equal(chipFor(doc, all)?.lookup?.kind, "drive");
  assert.equal(chipFor(pr, all)?.lookup?.kind, "pr");
  assert.match(chipFor(slack, all)?.key ?? "", /^slack:/);
  assert.match(chipFor(jenkins, all)?.key ?? "", /^jenkins:/);
  assert.equal(chipFor("https://example.com/x", all), undefined);
  assert.equal(chipFor("not a url", all), undefined);
  assert.equal(chipFor("https://user@github.com/owner/repo/pull/7", all), undefined);
});

test("a disabled provider leaves its URLs bare and others unaffected", () => {
  const text = `${doc} ${pr} ${slack} ${jenkins}`;
  assert.deepEqual(
    findChips(text, only("slack")).map(({ key }) => key),
    ["slack:C0123456789:p1234567890123456"],
  );
  const rendered = renderChips(text, () => "Title", withProviders({ ...allProviders, prs: false }));
  assert.ok(rendered.includes(` ${pr} `));
  assert.ok(rendered.includes(`Doc · Title](${doc})`));
  assert.equal(renderChips(text, () => "Title", only("docs")).replace(`[\u{f0219} Doc · Title](${doc})`, doc), text);
});

test("Jenkins links need a configured host, and Docs chips skip the title lookup without a Drive server", () => {
  assert.equal(chipFor(jenkins, defaultChipOptions), undefined);
  const untitled = chipFor(doc, { ...all, driveTitles: false });
  assert.equal(untitled?.lookup, undefined);
  assert.equal(
    renderChips(doc, () => undefined, { ...all, driveTitles: false }),
    `[\u{f0219} Doc](${doc})`,
  );
});
