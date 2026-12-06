import assert from "node:assert/strict";
import test from "node:test";
import type { ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { browserDefaults, readReview } from "../config.ts";
import { buildTimeline, createContextView } from "../context.ts";
import { startReviewServer } from "../server.ts";

const fixtures = (rows: object[]) =>
  rows.map((row, i) => ({
    id: String(i),
    parentId: i ? String(i - 1) : null,
    timestamp: new Date(i * 1000).toISOString(),
    ...row,
  })) as SessionEntry[];
const prompt = { role: "user", content: "private fixture prompt", timestamp: 0 } as const;
const request = (usage: object, stopReason = "stop") => ({
  type: "message",
  message: { role: "assistant", provider: "fixture", model: "small", usage, stopReason },
});

test("records first request and follow-ups separately with model and compaction boundaries", () => {
  const entries = fixtures([
    { type: "model_change", provider: "fixture", modelId: "small" },
    { type: "message", message: prompt },
    request({ input: 40, cacheRead: 0, cacheWrite: 12, output: 3 }, "toolUse"),
    { type: "model_change", provider: "fixture", modelId: "large" },
    request({ input: 6, cacheRead: 52, cacheWrite: 0, output: 7 }),
    { type: "compaction", tokensBefore: 65, summary: "private fixture compaction" },
    { type: "message", message: prompt },
    request({ input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }, "aborted"),
    request({ input: 40, output: 8 }),
  ]);
  const { items } = buildTimeline(entries);
  assert.deepEqual(
    items.map(item => item.kind),
    ["model", "turn", "model", "compact", "turn"],
  );
  const first = items[1],
    switchModel = items[2],
    second = items[4];
  assert.ok(first?.kind === "turn" && second?.kind === "turn" && switchModel?.kind === "model");
  const firstRequest = first.requests[0];
  const secondRequest = first.requests[1];
  assert.ok(firstRequest && secondRequest);
  assert.deepEqual([firstRequest.order, switchModel.order, secondRequest.order], [2, 3, 4]);
  assert.deepEqual(
    first.requests.map(r => [r.id, r.at]),
    [
      ["2", 2000],
      ["4", 4000],
    ],
  );
  assert.deepEqual(
    first.requests.map(r => [r.input, r.read, r.write, r.prompt, r.contextAfterEstimate]),
    [
      [40, 0, 12, 52, 55],
      [6, 52, 0, 58, 65],
    ],
  );
  assert.deepEqual(
    second.requests.map(r => [r.input, r.read, r.prompt]),
    [
      [null, null, null],
      [40, null, null],
    ],
  );
  assert.doesNotMatch(JSON.stringify(items), /private fixture/);
});

test("only opted-in clients can fetch bounded previews; reset revokes grants", async t => {
  const view = createContextView();
  const entries = fixtures([{ type: "message", message: prompt }]);
  const makeContext = () =>
    ({
      cwd: process.cwd(),
      model: { id: "small", provider: "fixture", name: "Fixture" },
      getContextUsage: () => ({ tokens: 17, contextWindow: 40, percent: 42.5 }),
      sessionManager: {
        getBranch: () => entries,
        buildSessionProjection: () => ({
          entries: [{ sourceEntry: entries[0]!, messages: [prompt] }],
          messages: [prompt],
          thinkingLevel: "off",
          model: null,
        }),
      } satisfies Pick<ExtensionContext["sessionManager"], "getBranch" | "buildSessionProjection">,
    }) as unknown as ExtensionContext;
  const server = await startReviewServer(
    process.cwd(),
    { isIdle: () => true, hasModel: () => true, sendPrompt: () => {} },
    browserDefaults(readReview({ getSettings: () => ({}) })),
    view.routes(makeContext()),
  );
  t.after(() => server.close());
  const url = new URL(server.url);
  const Authorization = `Bearer ${url.hash.slice(1)}`;
  const { epoch } = await (await fetch(new URL("/api/session", url), { headers: { Authorization } })).json();
  const raw = (path: string, extra: RequestInit = {}, auth = true) =>
    fetch(new URL(path, url), {
      ...extra,
      headers: { ...(auth && { Authorization }), "X-Pi-Session": epoch, ...extra.headers },
    });
  const post = (body: object) =>
    raw("/api/context/inspection", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const content = (grant: string) => raw("/api/context/content", { headers: { "X-Pi-Inspection": grant } });
  assert.equal((await raw("/context")).status, 200);
  assert.equal((await raw("/api/context/usage", {}, false)).status, 401);
  const reconstructed = await (await raw("/api/context/usage")).json();
  assert.deepEqual(reconstructed.breakdown, {
    source: "reconstructed",
    groups: [{ role: "user", messages: 1, tokens: Math.ceil(prompt.content.length / 4) }],
  });
  assert.equal((await content("")).status, 403);
  view.observe([{ role: "user", content: "earlier hidden capture", timestamp: 1 }]);
  const { grant } = await (await post({ enabled: true })).json();
  assert.equal((await content("another-browser")).status, 403);
  assert.deepEqual(await (await content(grant)).json(), {
    source: "reconstructed",
    total: 1,
    messages: [{ role: "user", text: prompt.content, truncated: false }],
  });
  view.observe([
    {
      role: "user",
      timestamp: 2,
      content: [
        { type: "text", text: "<private>" + "a".repeat(3000) },
        { type: "image", data: "private image bytes", mimeType: "image/png" },
      ],
    },
  ]);
  const result = await (await content(grant)).json();
  assert.equal(result.source, "observed");
  assert.equal(result.messages[0].text.length, 2400);
  assert.equal(result.messages[0].truncated, true);
  const usage = await raw("/api/context/usage");
  assert.equal(usage.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await usage.text(), /private fixture prompt|earlier hidden capture|<private>|private image bytes/);
  await post({ enabled: false, grant });
  assert.equal((await content(grant)).status, 403);
  const second = await (await post({ enabled: true })).json();
  assert.equal((await (await content(second.grant)).json()).source, "reconstructed");
  view.reset();
  assert.equal((await content(second.grant)).status, 403);
  await server.close();
  await assert.rejects(content(second.grant));
});
