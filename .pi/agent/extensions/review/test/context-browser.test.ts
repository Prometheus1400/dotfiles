import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { ContextWithSystemEvent, ExtensionContext, SessionEntry } from "@earendil-works/pi-coding-agent";
import { browserDefaults, readReview } from "../config.ts";
import { createContextView } from "../context.ts";
import { startReviewServer } from "../server.ts";

// Optional: PI_CONTEXT_PLAYWRIGHT=playwright-core PI_CONTEXT_CHROMIUM=/path/to/chromium node --test test/context-browser.test.ts
const playwright = process.env.PI_CONTEXT_PLAYWRIGHT;
const executablePath = process.env.PI_CONTEXT_CHROMIUM;

test(
  "Context connects before appearance, keeps the reader's place and deals with offline/inspection failures",
  {
    skip: !playwright || !executablePath ? "Set PI_CONTEXT_PLAYWRIGHT and PI_CONTEXT_CHROMIUM to run the Chromium smoke test" : false,
    timeout: 30_000,
  },
  async t => {
    const { chromium } = await import(playwright!);
    const view = createContextView();
    const entries: SessionEntry[] = [];
    const messages: { role: "user"; content: string; timestamp: number }[] = [];
    const appendTurn = (name: string) => {
      const index = entries.length;
      const at = 1700000000000 + index * 1000;
      const user = { role: "user", content: name, timestamp: at } as const;
      messages.push(user);
      entries.push({
        type: "message",
        id: `e${index}`,
        parentId: index ? `e${index - 1}` : null,
        timestamp: new Date(at).toISOString(),
        message: user,
      });
      entries.push({
        type: "message",
        id: `e${index + 1}`,
        parentId: `e${index}`,
        timestamp: new Date(at + 750).toISOString(),
        message: {
          role: "assistant",
          timestamp: at + 250,
          provider: "fixture",
          model: "small",
          content: [],
          api: "anthropic-messages",
          stopReason: "stop",
          usage: {
            input: 20,
            output: 5,
            cacheRead: 150,
            cacheWrite: 40,
            totalTokens: 215,
            cost: { input: 0.1, output: 0.1, cacheRead: 0.01, cacheWrite: 0.06, total: 0.27 },
          },
        },
      });
    };
    for (let i = 0; i < 40; i++) appendTurn(`Fixture prompt ${i}`);
    const ctx = {
      cwd: process.cwd(),
      model: { id: "small", provider: "fixture", name: "Fixture" },
      getContextUsage: () => ({ tokens: 120, contextWindow: 2000, percent: 6 }),
      sessionManager: { getBranch: () => entries, buildSessionProjection: () => ({ messages }) },
    } as unknown as ExtensionContext;
    const server = await startReviewServer(
      process.cwd(),
      { isIdle: () => true, hasModel: () => true, sendPrompt: () => {} },
      browserDefaults(readReview({ getSettings: () => ({}) })),
      view.routes(ctx),
    );
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1000, height: 750 } });
    const errors: string[] = [];
    page.on("pageerror", (error: Error) => errors.push(error.message));
    const routeJson = (
      route: { fulfill: (response: { status?: number; json: unknown }) => Promise<unknown> },
      json: unknown,
      status?: number,
    ) => route.fulfill({ status, json });
    let mode: "offline" | "broken" | "live" = "offline";
    let usageRequests = 0;
    await page.route("**/api/context/usage", (route: Parameters<typeof routeJson>[0] & { continue: () => Promise<unknown> }) => {
      usageRequests++;
      return mode === "offline"
        ? routeJson(route, { error: "Fixture disconnected" }, 503)
        : mode === "broken"
          ? routeJson(route, { breakdown: null })
          : route.continue();
    });
    let appearancePending = false;
    let releaseAppearance!: () => void;
    const appearance = new Promise<void>(resolve => {
      releaseAppearance = resolve;
    });
    await page.route("**/api/appearance", async (route: { continue: () => Promise<unknown> }) => {
      appearancePending = true;
      await appearance;
      await route.continue();
    });
    await page.goto(server.url.replace("/#", "/context?fixture#"));
    const offline = page.locator("#connection").filter({ hasText: /^Offline$/ });
    await offline.waitFor();
    assert.equal(appearancePending, true);
    assert.equal(await page.getByText("Unavailable while offline.").count(), 5);
    mode = "live";
    await page.locator("#refresh").click();
    await page
      .locator("#connection")
      .filter({ hasText: /^Live$/ })
      .waitFor();
    releaseAppearance();
    await page.waitForSelector("#timeline details");
    assert.equal(await page.locator(".context-chart-link").count(), 36);
    assert.equal(await page.locator('.context-chart-link[tabindex="0"]').count(), 1);
    await page.locator("[data-chart-toggle]").click();
    assert.equal(await page.locator(".context-chart-link").count(), 40);
    await page.locator("#timeline-unit").selectOption("cost");
    const chartFocus = page.locator('.context-chart-link[tabindex="0"]');
    await chartFocus.focus();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("Enter");
    assert.equal(await page.locator(".context-selected").count(), 1);
    assert.equal(await page.evaluate(() => document.activeElement?.classList.contains("context-selected")), true);

    const reading = page.locator("#timeline details").nth(25).locator("summary");
    const id: string = await reading.evaluate((node: Element) => (node.parentElement as HTMLElement).dataset.id);
    const fixed = page.locator(`#timeline details[data-id=${id}]`);
    await fixed.locator("summary").click();
    await fixed.locator("summary").evaluate((node: Element) => node.scrollIntoView({ block: "start" }));
    const before = (await fixed.boundingBox()).y;
    appendTurn("New content after the reader starts reading");
    await page.locator("#refresh").evaluate((node: HTMLElement) => node.click());
    await page.locator("#timeline details").nth(40).waitFor();
    assert.equal(await page.locator("#timeline details").count(), 41);
    assert.equal(Math.abs((await fixed.boundingBox()).y - before) < 3, true);
    assert.equal(await fixed.getAttribute("open"), "");
    assert.equal(await fixed.locator("summary").evaluate((node: Element) => node === document.activeElement), true);

    await page.locator("#inspect").click();
    await page.waitForSelector(".context-preview");
    const priorPreview = page.locator(".context-preview summary").first();
    const previewId: string = await priorPreview.evaluate((node: Element) => (node.parentElement as HTMLElement).dataset.id);
    const preview = page.locator(`.context-preview[data-id='${previewId}']`);
    await preview.locator("summary").click();
    appendTurn("Newest private prompt");
    view.observe(messages);
    mode = "broken";
    await page.locator("#refresh").evaluate((node: HTMLElement) => node.click());
    await page
      .locator("#error")
      .filter({ hasText: /^Could not display Context data/ })
      .waitFor();
    assert.equal(await page.locator("#connection").textContent(), "Live");
    await page.locator(".context-preview").nth(41).waitFor();
    assert.equal(await page.locator(".context-preview").count(), 42);
    assert.equal(await preview.getAttribute("open"), "");
    assert.equal(await preview.locator("summary").evaluate((node: Element) => node === document.activeElement), true);
    mode = "offline";
    await page.locator("#refresh").evaluate((node: HTMLElement) => node.click());
    await offline.waitFor();
    assert.match(await page.locator("#updated").textContent(), /^Stale/);
    assert.equal(await page.locator("#timeline details").count(), 41);
    assert.equal(await page.locator("#inspect").textContent(), "Stop");
    view.reset();
    mode = "live";
    await page.locator("#refresh").evaluate((node: HTMLElement) => node.click());
    await page
      .locator("#inspection-status")
      .filter({ hasText: /^Inspection stopped: access/ })
      .waitFor();
    assert.equal(await page.locator(".context-preview").count(), 0);

    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const beforeHide = usageRequests;
    await page.locator("#refresh").evaluate((node: HTMLElement) => node.click());
    assert.equal(usageRequests, beforeHide);
    const visibleRefresh = page.waitForResponse("**/api/context/usage");
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: false });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await visibleRefresh;
    assert.equal(usageRequests, beforeHide + 1);
    assert.deepEqual(errors, []);
  },
);

test(
  "Context reports ACP evidence and unavailable fields before revealing any content",
  {
    skip: !playwright || !executablePath ? "Set PI_CONTEXT_PLAYWRIGHT and PI_CONTEXT_CHROMIUM to run the Chromium smoke test" : false,
    timeout: 30_000,
  },
  async t => {
    const { chromium } = await import(playwright!);
    const cwd = mkdtempSync(join(tmpdir(), "review-context-browser-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const sessionFile = join(cwd, "fixture.jsonl");
    const view = createContextView();
    const assistant = (input: number, cacheRead: number, timestamp: number, content: object[] = []) => ({
      role: "assistant",
      provider: "fixture",
      model: "small",
      content,
      timestamp,
      stopReason: "stop",
      usage: { input, cacheRead, cacheWrite: 0, output: 1, cost: { input: 0.25, cacheWrite: 0, total: 0.5 } },
    });
    const user = { role: "user", content: "private user fixture", timestamp: 500 } as const;
    const entries = [
      user,
      assistant(8, 92, 800, [{ type: "toolCall", name: "compress", id: "call", arguments: {} }]),
      assistant(50, 10, 2200),
    ].map((message, i) => ({
      type: "message",
      id: String(i),
      parentId: i ? String(i - 1) : null,
      timestamp: new Date(500 + i * 1000).toISOString(),
      message,
    })) as SessionEntry[];
    writeFileSync(
      `${sessionFile}.acp.json`,
      JSON.stringify({
        schemaVersion: 1,
        blocks: [
          {
            blockId: "b1",
            runId: "run",
            tier: 1,
            active: true,
            createdAt: 1800,
            compressedTokens: 80,
            compressCallId: "call",
            summary: "private sidecar fixture",
          },
        ],
      }),
    );
    mkdirSync(join(cwd, ".pi"));
    writeFileSync(
      join(cwd, ".pi", "acp.json"),
      JSON.stringify({
        enabled: true,
        compress: {
          providers: { fixture: { models: { small: { maxContextLimit: "73%", emergencyThresholdPercent: "93%" } } } },
        },
      }),
    );
    const tool = (toolName: string, text: string, timestamp: number): ContextWithSystemEvent["messages"][number] => ({
      role: "toolResult",
      toolCallId: toolName,
      toolName,
      content: [{ type: "text", text }],
      isError: false,
      timestamp,
    });
    const messages = [
      user,
      tool("read", "private old output fixture", 600),
      tool("acp_status", "private ACP tool fixture", 650),
      { ...user, timestamp: 1000 },
      tool("bash", "private current tool fixture", 1100),
    ];
    const ctx = {
      cwd,
      model: { id: "small", provider: "fixture", name: "Fixture" },
      getContextUsage: () => ({ tokens: 60, contextWindow: 2000, percent: 3 }),
      sessionManager: { getBranch: () => entries, getSessionFile: () => sessionFile, buildSessionProjection: () => ({ messages }) },
    } as unknown as ExtensionContext;
    const server = await startReviewServer(
      cwd,
      { isIdle: () => true, hasModel: () => true, sendPrompt: () => {} },
      browserDefaults(readReview({ getSettings: () => ({}) })),
      view.routes(ctx),
    );
    t.after(() => server.close());
    const browser = await chromium.launch({ executablePath });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: "en-US" });
    await page.goto(server.url.replace("/#", "/context?fixture#"));
    await page.getByText("Request costs by timing signal, not cause").waitFor();
    assert.match(await page.locator("#occupancy").textContent(), /Live effective window and threshold token counts: unavailable/);
    assert.match(await page.locator("#occupancy dl").textContent(), /Configured forced nudge73%Configured emergency truncation93%/);
    assert.match(await page.locator("#cache").textContent(), /\$0\.50.*Miss cost by cause \(.*\)Unknown/);
    assert.match(await page.locator("#cache").textContent(), /After ACP fold · 1 request\$0\.25/);
    assert.match(await page.locator("#event-acp-b1").textContent(), /100 → 60 prompt tokens \(not fold savings\).*Payback unavailable/);
    assert.match(await page.locator("#cache").textContent(), /Suggestions unavailable until the next context-hook capture/);
    assert.doesNotMatch(await page.locator("body").textContent(), /private .* fixture/);
    view.observe(messages);
    await page.locator("#refresh").click();
    await page.locator("#cache").getByText("Tool result · read", { exact: false }).waitFor();
    assert.match(await page.locator("#cache").textContent(), /≈7 text tokens/);
    assert.doesNotMatch(await page.locator("#cache").textContent(), /Tool result · (bash|acp_status)/);
    assert.doesNotMatch(await page.locator("body").textContent(), /private .* fixture/);
    await page.locator("#inspect").click();
    await page.locator(".context-preview").filter({ hasText: "Tool result · read" }).locator("summary").click();
    await page.locator(".context-preview").getByText("private old output fixture").waitFor();
    assert.doesNotMatch(await page.locator("body").textContent(), /private sidecar fixture/);
  },
);
