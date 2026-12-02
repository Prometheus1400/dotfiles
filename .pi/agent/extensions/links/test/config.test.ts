import assert from "node:assert/strict";
import { test } from "node:test";
import { fakePi } from "../../../../tests/fake-pi.ts";
import { decodeSection, defaults } from "../../lib/settings.ts";
import { linksSettings } from "../config.ts";
import links from "../index.ts";

test("defaults match the documented values", () => {
  assert.deepEqual(defaults(linksSettings), {
    enabled: true,
    style: true,
    driveStartMs: 15_000,
    driveCallMs: 8_000,
    driveIdleMs: 60_000,
    maxPendingPrs: 8,
    prTimeoutMs: 8_000,
    titleCells: 140,
    jenkinsHosts: [],
    providers: { docs: true, slack: true, jenkins: true, prs: true },
  });
});

test("a Drive server and Jenkins hosts come from settings", () => {
  const { value, problems } = decodeSection(linksSettings, {
    links: { driveServer: ["drive-mcp", "run"], jenkinsHosts: ["ci.example.com"] },
  });
  assert.deepEqual(value.driveServer, ["drive-mcp", "run"]);
  assert.deepEqual(value.jenkinsHosts, ["ci.example.com"]);
  assert.deepEqual(problems, []);
});

test("partial provider settings keep the other defaults; invalid values fall back and are reported", () => {
  const { value, problems } = decodeSection(linksSettings, {
    links: { providers: { slack: false, gitlab: true }, titleCells: 0, prTimeoutMs: "fast" },
  });
  assert.deepEqual(value.providers, { docs: true, slack: false, jenkins: true, prs: true });
  assert.equal(value.titleCells, 140);
  assert.equal(value.prTimeoutMs, 8_000);
  assert.deepEqual(problems.map(problem => problem.split(":")[0]).sort(), [
    "links.prTimeoutMs",
    "links.providers.gitlab",
    "links.titleCells",
  ]);
});

test("links.enabled false registers nothing", () => {
  const pi = fakePi({ settings: { links: { enabled: false } } });
  links(pi);
  assert.equal(pi.handlers.size, 0);
});

test("links.style false keeps chips without the composer decorator", () => {
  const pi = fakePi({ settings: { links: { style: false } } });
  links(pi);
  assert.ok(pi.handlers.has("input"));
  assert.ok(!pi.handlers.has("resources_discover"));
});
