import { access } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import type { Browser, Page } from "puppeteer-core";
import { paletteCss, type ImageAppearance } from "./styles.ts";

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    c =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]!,
  );

const embeddedImage = /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[\w+/]+={0,2}$/i;

export async function markdownHtml(source: string, appearance: ImageAppearance) {
  const [{ Marked }, { default: hljs }] = await Promise.all([import("marked"), import("highlight.js")]);
  const markdown = new Marked({
    renderer: {
      html: ({ text }) => escapeHtml(text),
      code: ({ text, lang }) => {
        const language = lang?.trim().split(/\s+/)[0];
        const body =
          language && hljs.getLanguage(language) ? hljs.highlight(text, { language, ignoreIllegals: true }).value : escapeHtml(text);
        return `<pre><code>${body}</code></pre>`;
      },
      link({ tokens }) {
        return `<a>${this.parser.parseInline(tokens)}</a>`;
      },
      image: ({ href, text }) =>
        embeddedImage.test(href)
          ? `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}">`
          : `<span class="asset">${escapeHtml(text || "Image")}</span>`,
    },
  });
  const light = !("light" in appearance) || appearance.light;
  const classes = `${appearance.style} ${light ? "light" : "dark"}`;
  const palette = appearance.style === "pi" ? `:root.pi { ${paletteCss(appearance.palette)} }` : "";
  return `<!doctype html><html class="${classes}"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>${styles}${palette}</style></head><body><article>${markdown.parse(source)}</article></body></html>`;
}

const styles = `
:root { color-scheme: dark; --bg:#151821; --surface:#202531; --ink:#e6edf7; --muted:#a3afc2; --line:#373f50; --accent:#8bb8ff; --string:#a6dc9a; --keyword:#dfa7ef; --number:#ffd590; }
:root.light { color-scheme:light; --bg:#fafbff; --surface:#edf1f7; --ink:#253247; --muted:#52617a; --line:#cad4e4; --accent:#245cb0; --string:#366c25; --keyword:#833993; --number:#9b4d11; }
:root.paper { --bg:#fbf6e9; --surface:#f0e7d6; --ink:#342a24; --muted:#63574c; --line:#d7c6ab; --accent:#873c28; --heading:#3e2c24; --keyword:#7d356c; --string:#365e3e; --number:#9a4b26; }
:root.cursor { --bg:#fff; --surface:#f8f8f8; --ink:#3b3b3b; --muted:#616161; --line:#e5e5e5; --accent:#005fb8; --heading:#1f1f1f; --code:#3b3b3b; --comment:#008000; --keyword:#0000ff; --string:#a31515; --number:#098658; --type:#267f99; --function:#795e26; }
* { box-sizing:border-box; }
html { scrollbar-width:none; background:var(--bg); color:var(--ink); }
body { margin:0; }
article { margin-inline:auto; padding-block:.46em; padding-inline:.82em; font:20px/1.48 -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; overflow-wrap:anywhere; }
.paper article { font-family: Georgia, 'Times New Roman', serif; line-height:1.55; }
h1,h2,h3,h4 { color:var(--heading, var(--ink)); letter-spacing:-.018em; line-height:1.22; margin:1.15em 0 .42em; }
h1 { font-size:1.7em; } h2 { font-size:1.35em; } h3 { font-size:1.16em; }
h1,h2 { padding-bottom:.28em; border-bottom:1px solid var(--line); }
article > :first-child { margin-top:0; } article > :last-child { margin-bottom:0; }
p,ul,ol,pre,table,blockquote { margin:.85em 0; }
a { color:var(--accent); text-decoration:underline; }
blockquote { border-left:3px solid var(--accent); padding:.2em 1em; color:var(--muted); background:var(--surface); }
code,pre { font: .9em/1.5 ui-monospace, 'SF Mono', Menlo, monospace; }
code { color:var(--code, var(--ink)); background:var(--surface); padding:2px 5px; border-radius:4px; }
pre { background:var(--surface); padding:.55em .7em; border:1px solid var(--line); border-radius:6px; white-space:pre-wrap; }
pre code { color:var(--ink); background:none; padding:0; font-size:inherit; }
.hljs-keyword { color:var(--keyword); }
.hljs-built_in,.hljs-type { color:var(--type, var(--keyword)); }
.hljs-comment,.hljs-quote { color:var(--comment, var(--muted)); }
.hljs-string,.hljs-regexp { color:var(--string); }
.hljs-number,.hljs-literal { color:var(--number); }
.hljs-title { color:var(--function, var(--accent)); }
.hljs-attr,.hljs-tag { color:var(--accent); }
table { width:100%; table-layout:fixed; border-collapse:collapse; } td,th { padding:.22em .36em; border:1px solid var(--line); }
th, tr:nth-child(even) { background:var(--surface); }
hr { border:0; border-top:1px solid var(--line); margin:1.6em 0; }
img { max-width:100%; border-radius:5px; } .asset { color:var(--muted); font-style:italic; }
li:has(> input[type=checkbox]) { list-style:none; } input[type=checkbox] { accent-color:var(--accent); margin-left:-1.2em; }
.cursor article { font-family:-apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif; line-height:1.57; }
.cursor :is(h1,h2,h3,h4,h5,h6) { color:var(--heading); font-weight:600; letter-spacing:normal; line-height:1.25; }
.cursor h1 { font-size:2em; } .cursor h2 { font-size:1.5em; } .cursor h3 { font-size:1.25em; }
.cursor a { text-decoration:none; }
.cursor pre { border-radius:3px; }
.cursor :not(pre) > code { background:#ededed; }
.cursor blockquote { border-color:var(--line); border-left-width:5px; color:var(--ink); border-radius:2px; }
.cursor :is(td,th) { border-inline:0; text-align:left; }
.cursor th { border-bottom-color:#777; }
.cursor :is(th,tr:nth-child(even)) { background:none; }
`;

export async function chromePath(): Promise<string> {
  const configured = process.env.PI_MD_CHROME;
  if (configured) {
    await access(configured, constants.X_OK);
    return configured;
  }
  const candidates = [
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    `${homedir()}/Applications/Google Chrome.app/Contents/MacOS/Google Chrome`,
    ...["chromium", "chromium-browser", "google-chrome"].flatMap(name =>
      (process.env.PATH ?? "")
        .split(":")
        .filter(Boolean)
        .map(dir => resolve(dir, name)),
    ),
  ];
  for (const path of candidates) {
    if (
      await access(path, constants.X_OK).then(
        () => true,
        () => false,
      )
    )
      return path;
  }
  throw new Error("Chrome not found; set PI_MD_CHROME to a Chromium executable");
}

export function createBrowserRenderer() {
  let page: Promise<Page> | undefined;
  let browser: Browser | undefined;
  const controller = new AbortController();
  let closing: Promise<void> | undefined;
  let loadedHtml: string | undefined;
  let width = 0;
  let height = 0;

  const openPage = async () => {
    const { default: puppeteer } = await import("puppeteer-core");
    const executablePath = await chromePath();
    controller.signal.throwIfAborted();
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      pipe: true,
      timeout: 10_000,
      protocolTimeout: 8_000,
      signal: controller.signal,
      handleSIGINT: false,
      handleSIGTERM: false,
      handleSIGHUP: false,
      env: { HOME: homedir(), PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, LANG: process.env.LANG },
      args: ["--disable-background-networking", "--no-first-run", "--hide-scrollbars"],
    });
    controller.signal.throwIfAborted();
    const [tab] = await browser.pages();
    const active = tab ?? (await browser.newPage());
    await active.setOfflineMode(true);
    return active;
  };

  return {
    async capture(html: string, pixelWidth: number, pixelHeight: number, rowHeight: number, top: number, zoom = 100, fromZoom = zoom) {
      const tab = await (page ??= openPage());
      if (width !== pixelWidth || height !== pixelHeight) {
        await tab.setViewport({ width: pixelWidth, height: pixelHeight, deviceScaleFactor: 1 });
        width = pixelWidth;
        height = pixelHeight;
      }
      if (loadedHtml !== html) {
        await tab.setContent(html, { waitUntil: "load", timeout: 8_000 });
        loadedHtml = html;
      }
      const { rows, offset, visibleRows } = await tab.evaluate(
        (cell: number, wanted: number, height: number, zoom: number, fromZoom: number) => {
          const article = document.querySelector("article")!;
          const position = (element: Element) => {
            const rect = element.getBoundingClientRect();
            return { top: rect.top + window.scrollY, height: rect.height };
          };
          // Anchor zoom to the same document block (and approximate position within it).
          let anchor: Element | undefined;
          let fraction = 0;
          if (zoom !== fromZoom && wanted > 0) {
            article.style.zoom = String((cell * fromZoom) / 2200);
            const y = wanted * cell;
            for (const element of article.children) {
              const rect = position(element);
              if (rect.top > y) break;
              anchor = element;
              fraction = Math.min(1, (y - rect.top) / Math.max(1, rect.height));
            }
          }
          article.style.zoom = String((cell * zoom) / 2200);
          if (anchor) {
            const rect = position(anchor);
            wanted = Math.floor((rect.top + fraction * rect.height) / cell);
          }
          const rows = Math.max(1, Math.ceil(article.getBoundingClientRect().height / cell));
          const visibleRows = Math.min(rows, Math.max(1, Math.floor(height / cell)));
          const offset = Math.max(0, Math.min(wanted, rows - visibleRows));
          document.body.style.minHeight = `${rows * cell}px`;
          window.scrollTo(0, offset * cell);
          return { rows, offset, visibleRows };
        },
        rowHeight,
        top,
        pixelHeight,
        zoom,
        fromZoom,
      );
      const imageHeight = visibleRows * rowHeight;
      const png = await tab.screenshot({
        encoding: "base64",
        type: "png",
        captureBeyondViewport: false,
        ...(imageHeight < pixelHeight ? { clip: { x: 0, y: 0, width: pixelWidth, height: imageHeight } } : {}),
      });
      return { png, offset, rows, visibleRows };
    },
    close() {
      controller.abort();
      return (closing ??= Promise.resolve(page)
        .catch(() => undefined)
        .then(() => browser?.close())
        .catch(() => {}));
    },
  };
}
