import assert from "node:assert/strict";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { chromePath, createBrowserRenderer, markdownHtml } from "../browser.ts";
import type { ImageAppearance } from "../styles.ts";

// Rendering tests need a real Chromium; without one they skip.
const noChrome = await chromePath().then(
  () => false,
  () => "Chrome not found; set PI_MD_CHROME to a Chromium executable",
);

const classic = { style: "classic", light: false } as const;

const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8VkAAAAASUVORK5CYII=";

test("renders GFM and embedded raster images without loading external assets or executing HTML", async () => {
  const html = await markdownHtml(
    [
      "# Title",
      "| a | b |\n| --- | --- |\n| 1 | 2 |",
      "- [x] done",
      "```ts\nconst x = true;\n```",
      "<script>throw 0</script>",
      `![embedded](data:image/png;base64,${pixel}) ![remote](https://example.com/remote.png) ![local](../local.png)`,
      "![SVG](data:image/svg+xml;base64,PHN2Zy8+)",
    ].join("\n\n"),
    classic,
  );
  assert.match(html, /<h1>Title<\/h1>/);
  assert.match(html, /<table>/);
  assert.match(html, /type="checkbox"/);
  assert.match(html, /hljs-keyword">const/);
  assert.match(html, /&lt;script&gt;throw 0/);
  assert.match(html, /img-src data:/);
  assert.ok(html.includes(`<img src="data:image/png;base64,${pixel}" alt="embedded">`));
  assert.match(html, /class="asset">remote/);
  assert.match(html, /class="asset">local/);
  assert.match(html, /class="asset">SVG/);
  assert.doesNotMatch(html, /example\.com|\.\/local\.png|<script>|data:image\/svg/);
});

test("Chrome captures a viewport-sized PNG and scrolls to a clamped offset", { skip: noChrome }, async () => {
  const browser = createBrowserRenderer();
  try {
    const sample = Array.from({ length: 36 }, (_, i) => `## Heading ${i}\n\nParagraph ${i}`).join("\n\n");
    const html = await markdownHtml(sample, classic);
    const top = await browser.capture(html, 640, 300, 15, 0);
    const bottom = await browser.capture(html, 640, 300, 15, 10_000);
    const zoomed = await browser.capture(html, 640, 300, 15, 30, 150, 100);
    const resized = await browser.capture(html, 480, 240, 15, 0);
    const bytes = Buffer.from(top.png, "base64");
    assert.equal(bytes.readUInt32BE(16), 640);
    assert.equal(bytes.readUInt32BE(20), 300);
    assert.equal(Buffer.from(resized.png, "base64").readUInt32BE(16), 480);
    assert.equal(top.rows, bottom.rows);
    assert.equal(bottom.offset, bottom.rows - 20);
    assert.ok(Math.abs(zoomed.offset - 45) <= 2, `Zoom anchor moved to row ${zoomed.offset}`);
    assert.notEqual(bottom.png, top.png);
  } finally {
    await browser.close();
  }
});

test("short previews crop to full cell rows and follow zoom at Rex cell sizes", { skip: noChrome }, async () => {
  const browser = createBrowserRenderer();
  try {
    const html = await markdownHtml("# A short document\n\nReadable body text.", classic);
    const base = await browser.capture(html, 1600, 840, 42, 0);
    const zoomed = await browser.capture(html, 1600, 840, 42, 0, 150);
    const size = (png: string) => Buffer.from(png, "base64");
    assert.equal(size(base.png).readUInt32BE(16), 1600);
    assert.equal(size(base.png).readUInt32BE(20), base.rows * 42);
    assert.equal(base.rows, base.visibleRows);
    assert.ok(base.rows < 20);
    assert.ok(zoomed.rows > base.rows);
    assert.equal(size(zoomed.png).readUInt32BE(20), zoomed.rows * 42);
  } finally {
    await browser.close();
  }
});

test("image presets use their own backgrounds and Match Pi injects concrete palette colors", { skip: noChrome }, async () => {
  const pi = {
    style: "pi",
    light: false,
    palette: {
      bg: "#123456",
      surface: "#203040",
      ink: "#ddeeff",
      muted: "#aabbcc",
      line: "#567890",
      accent: "#89abcd",
      heading: "#abcdff",
      code: "#fedcba",
      comment: "#899aaa",
      string: "#aabb99",
      keyword: "#ccaaff",
      number: "#fedd88",
      type: "#99aaff",
      function: "#99ffaa",
    },
  } satisfies ImageAppearance;
  const source = "# A style sample\n\nA short paragraph.";
  const [standard, themed, cursor, paper] = await Promise.all([
    markdownHtml(source, classic),
    markdownHtml(source, pi),
    markdownHtml(source, { style: "cursor" }),
    markdownHtml(source, { style: "paper" }),
  ]);
  assert.match(themed, /class="pi dark"/);
  assert.match(themed, /:root\.pi \{ --bg:#123456;/);
  assert.match(themed, /--heading:#abcdff;.*--keyword:#ccaaff;/);
  assert.match(cursor, /class="cursor light"/);
  assert.match(cursor, /:root\.cursor \{ --bg:#fff;.*--accent:#005fb8;/);
  assert.match(cursor, /\.cursor article \{ font-family:[^;]*system-ui, sans-serif;/);
  assert.match(paper, /class="paper light"/);
  assert.match(paper, /\.paper article \{ font-family: Georgia/);
  const browser = createBrowserRenderer();
  try {
    const shots = [];
    for (const html of [standard, themed, cursor, paper]) shots.push((await browser.capture(html, 480, 180, 18, 0)).png);
    assert.equal(new Set(shots).size, 4);
  } finally {
    await browser.close();
  }
});

test("closing the viewer interrupts an in-flight Chrome launch", { timeout: 5_000 }, async () => {
  const temp = await mkdtemp("/tmp/pi-md-browser-test-");
  const chrome = process.env.PI_MD_CHROME;
  const browser = createBrowserRenderer();
  try {
    const fake = join(temp, "chrome");
    await writeFile(fake, `#!/bin/sh\nprintf started > "${temp}/started"\nexec sleep 30\n`, { mode: 0o700 });
    process.env.PI_MD_CHROME = fake;
    const capture = assert.rejects(browser.capture("", 120, 100, 20, 0));
    const deadline = AbortSignal.timeout(3_000);
    while (
      !(await access(join(temp, "started")).then(
        () => true,
        () => false,
      ))
    ) {
      await delay(20, undefined, { signal: deadline });
    }
    await browser.close();
    await capture;
  } finally {
    await browser.close();
    if (chrome === undefined) delete process.env.PI_MD_CHROME;
    else process.env.PI_MD_CHROME = chrome;
    await rm(temp, { recursive: true, force: true });
  }
});
