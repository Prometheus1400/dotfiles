import { extname, join, posix, relative, sep } from "node:path";
import hljs from "highlight.js/lib/common";
import { marked, Renderer, type TokensList } from "marked";
import sanitizeHtml from "sanitize-html";
import { readWorkingBytes, readWorkingFile } from "./files.ts";
import { git, nulList } from "./git-source.ts";
import { mdPath, walk, type Workspace } from "./workspace.ts";

export type Block = { start: number; end: number; source: string; html: string };

export async function documents(workspace: Workspace, signal: AbortSignal) {
  if (workspace.listing === "git") {
    const list = await git(
      workspace.root,
      [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ":(glob,icase)**/*.md",
        ":(glob,icase)**/*.markdown",
        ":(glob,icase)**/*.mdx",
      ],
      signal,
    );
    return [...new Set(nulList(list))].sort();
  }
  const found: string[] = [];
  await walk(
    workspace.root,
    7,
    (dir, entries) => {
      if (dir !== workspace.root && entries.some(e => e.name === ".git")) return false;
      for (const entry of entries) {
        if (found.length >= 4000) return false;
        if (entry.isFile() && !entry.name.startsWith(".") && mdPath.test(entry.name))
          found.push(relative(workspace.root, join(dir, entry.name)));
      }
      return true;
    },
    signal,
  );
  return found.sort();
}

// Same answer as `documents(workspace).includes(path)`, without listing every document in a large worktree.
async function isDocument(workspace: Workspace, path: string, signal: AbortSignal) {
  if (!mdPath.test(path) || path.split("/").some(part => !part || part === "." || part === "..")) return false;
  if (workspace.listing === "files") return (await documents(workspace, signal)).includes(path);
  const list = await git(
    workspace.root,
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", `:(literal)${path}`],
    signal,
  );
  return nulList(list).includes(path);
}

// Images are inlined as data URIs: the browser can't send the dashboard's bearer token with <img src>.
const imageTypes: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};
const imageLimit = 4 * 1024 * 1024,
  imagesLimit = 12 * 1024 * 1024;
export type ImageSources = ReadonlyMap<string, string>;

/** Workspace-relative path for a Markdown image reference, or undefined for remote, absolute, or escaping ones. */
export function imagePath(document: string, href: string): string | undefined {
  if (/^[a-z][a-z\d+.-]*:|^\/\/|^\//i.test(href)) return undefined;
  let decoded: string;
  try {
    decoded = decodeURI(href.replace(/[?#].*$/, ""));
  } catch {
    return undefined;
  }
  const path = posix.normalize(posix.join(posix.dirname(document.split(sep).join("/")), decoded));
  return path && path !== "." && !path.startsWith("../") && path !== ".." && imageTypes[extname(path).toLowerCase()] ? path : undefined;
}

async function loadImages(workspace: Workspace, document: string, tokens: TokensList): Promise<Map<string, string>> {
  const hrefs = new Set<string>();
  marked.walkTokens(tokens, token => {
    if (token.type === "image") hrefs.add(token.href);
  });
  const images = new Map<string, string>();
  let remaining = imagesLimit;
  for (const href of hrefs) {
    const path = imagePath(document, href);
    if (!path || remaining <= 0) continue;
    try {
      const bytes = await readWorkingBytes(workspace.root, path.split("/").join(sep), Math.min(imageLimit, remaining));
      remaining -= bytes.length;
      images.set(href, `data:${imageTypes[extname(path).toLowerCase()]};base64,${bytes.toString("base64")}`);
    } catch {
      /* Missing or oversized images render as their alt text. */
    }
  }
  return images;
}

const markdownOptions = { gfm: true, breaks: false };
const escapeAttr = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
function markdownRenderer(images: ImageSources) {
  const renderer = new Renderer();
  renderer.image = ({ href, title, text }) => {
    const src = images.get(href);
    const alt = escapeAttr(text);
    if (!src) return `<span class="image-missing">[image: ${alt || escapeAttr(href)}]</span>`;
    return `<img src="${src}" alt="${alt}"${title ? ` title="${escapeAttr(title)}"` : ""}>`;
  };
  const plainCode = renderer.code.bind(renderer);
  let budget = 96 * 1024;
  renderer.code = token => {
    const lang = token.lang?.trim().split(/\s+/, 1)[0]?.toLowerCase();
    if (!lang || !/^[\w+-]+$/.test(lang) || !hljs.getLanguage(lang) || token.text.length > Math.min(32 * 1024, budget))
      return plainCode(token);
    budget -= token.text.length;
    try {
      const html = hljs.highlight(token.text, { language: lang, ignoreIllegals: true }).value;
      return `<pre><code class="hljs language-${lang}">${html.replace(/\n$/, "")}\n</code></pre>\n`;
    } catch {
      return plainCode(token);
    }
  };
  return renderer;
}
const sanitize = (html: string) =>
  sanitizeHtml(html, {
    allowedTags: [...sanitizeHtml.defaults.allowedTags, "del", "s", "input", "img"],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      code: ["class"],
      span: ["class"],
      ol: ["start"],
      input: ["type", "disabled", "checked"],
      img: ["src", "alt", "title"],
    },
    allowedClasses: { code: ["hljs", /^language-[\w+-]+$/], span: [/^hljs-[\w-]+$/, /^[\w-]+_+$/, "image-missing"] },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: { img: ["data"] },
    allowProtocolRelative: false,
    transformTags: {
      a: sanitizeHtml.simpleTransform("a", { target: "_blank", rel: "noopener noreferrer" }),
      input: (_tag, attrs) => ({
        tagName: "input",
        attribs: { type: "checkbox", disabled: "", ...(attrs.checked !== undefined ? { checked: "" } : {}) },
      }),
    },
    exclusiveFilter: frame =>
      frame.tag === "a" && !/^(?:https?:\/\/|mailto:)/i.test(frame.attribs.href ?? "")
        ? "excludeTag"
        : // Only images the renderer inlined survive; raw HTML <img> and remote sources are dropped.
          frame.tag === "img" && !/^data:image\//.test(frame.attribs.src ?? ""),
  });

export function renderBlocks(
  source: string,
  images: ImageSources = new Map(),
  tokens = marked.lexer(source, markdownOptions),
): Block[] {
  const options = { ...markdownOptions, renderer: markdownRenderer(images) };
  const blocks: Block[] = [];
  let offset = 0,
    line = 1;
  for (const token of tokens) {
    const raw = token.raw;
    const at = source.indexOf(raw, offset);
    if (!raw || at < 0) {
      return source.trim()
        ? [{ start: 1, end: source.trimEnd().split("\n").length, source, html: sanitize(marked.parser(tokens, options)) }]
        : [];
    }
    line += source.slice(offset, at).split("\n").length - 1;
    const html = token.type === "space" || token.type === "def" ? "" : sanitize(marked.parser([token], options));
    if (html.trim()) {
      const text = raw.replace(/\n+$/, "");
      blocks.push({ start: line, end: line + text.split("\n").length - 1, source: text, html });
    }
    line += raw.split("\n").length - 1;
    offset = at + raw.length;
  }
  return blocks;
}

export async function readDocument(workspace: Workspace, path: string, signal: AbortSignal) {
  if (!(await isDocument(workspace, path, signal))) throw new Error("This document isn’t available in the selected worktree.");
  const source = (await readWorkingFile(workspace.root, path, 384 * 1024)).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const tokens = marked.lexer(source, markdownOptions);
  const images = await loadImages(workspace, path, tokens);
  return { source, images, tokens };
}
