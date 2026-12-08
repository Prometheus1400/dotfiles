import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { browserDefaults, readReview } from "../config.ts";
import { startReviewServer } from "../server.ts";

// Optional: PI_REVIEW_CHROMIUM=/path/to/chromium node --test test/markdown-browser.test.ts
const executablePath = process.env.PI_REVIEW_CHROMIUM;
test(
  "Markdown sidebar groups, row and cross-block comments, undo, and local conversation rendering",
  {
    skip: !executablePath && "Set PI_REVIEW_CHROMIUM to run the Markdown browser smoke test",
    timeout: 30_000,
  },
  async t => {
    const { launch } = await import("puppeteer-core");
    const root = await mkdtemp(join(await realpath(tmpdir()), "pi-markdown-browser-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const git = (...args: string[]) => execFileSync("git", ["-C", root, "-c", "core.hooksPath=/dev/null", ...args]);
    git("init", "-q");
    await writeFile(join(root, "clean.md"), "# Clean doc\n");
    git("add", ".");
    git("-c", "user.name=Tester", "-c", "user.email=test@example.com", "commit", "-qm", "Docs");
    const diagram = "```mermaid\ngraph LR\nA[Start] --> B[End]\n```";
    await writeFile(
      join(root, "changed.md"),
      ["| Name | State |", "| --- | --- |", "| alpha | beta |", "| gamma | delta |", "", "Next **paragraph**.", "", diagram].join("\n"),
    );
    const server = await startReviewServer(
      root,
      {
        isIdle: () => true,
        hasModel: () => true,
        sendPrompt(prompt) {
          server.delivery?.messageEnded({ role: "user", content: prompt, timestamp: 1 });
          server.delivery?.messageEnded({
            role: "assistant",
            timestamp: 2,
            provider: "fixture",
            model: "fixture",
            api: "anthropic-messages",
            stopReason: "stop",
            usage: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 0,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            content: [
              { type: "text", text: `**Rendered reply**\n\n${diagram}\n\n<img src="https://example.invalid/image.png" onerror="bad()">` },
            ],
          });
          server.delivery?.agentSettled(false);
        },
      },
      browserDefaults(readReview({ getSettings: () => ({}) })),
    );
    t.after(server.close);
    const browser = await launch({ executablePath, args: ["--no-sandbox"] });
    t.after(() => browser.close());
    const page = await browser.newPage();
    page.setDefaultTimeout(6_000);
    await page.setViewport({ width: 1400, height: 1100 });
    const failures: string[] = [],
      network: string[] = [];
    page.on("pageerror", error => failures.push(String(error)));
    page.on("request", request => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith(new URL(server.url).origin + "/")) network.push(request.url());
    });
    await page.goto(server.url.replace("/#", "/?fixture&md=changed.md#"));
    const click = async (selector: string) => {
      await page.waitForSelector(selector, { visible: true, timeout: 6_000 });
      await page.click(selector);
    };
    const decoded = (selector: string) => page.$eval(selector, el => (el as HTMLImageElement).decode());
    await page.waitForSelector('.document-group[aria-label="Changed"] [data-value="changed.md"]');
    await page.waitForSelector('.document img[alt="Mermaid diagram"]');
    await decoded('.document img[alt="Mermaid diagram"]');
    assert.equal(await page.$$eval(".document table", els => els.length), 1);
    assert.equal(await page.$$eval(".document thead th", els => els.length), 2);
    await click('[aria-label="Comment on table row at line 4"]');
    await page.type("#body", "Row draft");
    await click('#compose button[type="submit"]');
    await page.waitForSelector(".row-thread .comment-card");
    await page.evaluate(() => {
      const from = document.querySelector('[data-block="2"] .block-content:nth-child(2)')!.firstChild!;
      const to = document.querySelector('[data-block="3"] strong')!.firstChild!;
      const range = document.createRange();
      range.setStart(from, 0);
      range.setEnd(to, 9);
      const selection = getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await click('[data-act="selection-comment"]');
    assert.equal(await page.$eval(".composer-anchor pre", el => el.textContent), "delta Next paragraph");
    await page.type("#body", "Cross-block draft");
    await click('#compose button[type="submit"]');
    await page.waitForFunction(() => document.querySelectorAll("mark.doc-quote").length === 3);
    await click(".row-thread [data-act=delete]");
    await click("#toast [data-act=undo-markdown-delete]");
    await page.waitForSelector(".row-thread .comment-card");
    await click('[data-act="file"][data-value="clean.md"]');
    await page.waitForSelector('.document-group[aria-label="Recent"] [data-value="clean.md"]');
    await click('#rail [data-act="ask"]');
    await page.type("#body", "Explain this.");
    await click('#compose button[type="submit"]');
    await click('[data-act="messages"]');
    await page.waitForSelector(".agent-reply strong");
    assert.equal(await page.$eval(".agent-reply strong", el => el.textContent), "Rendered reply");
    await decoded('.agent-reply img[alt="Mermaid diagram"]');
    assert.deepEqual(network, []);
    assert.deepEqual(failures, []);
  },
);
