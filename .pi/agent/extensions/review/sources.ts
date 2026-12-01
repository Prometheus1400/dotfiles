import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, posix, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import hljs from 'highlight.js/lib/common';
import { marked, Renderer } from 'marked';
import sanitizeHtml from 'sanitize-html';
import { parseGitDiff, parseHunks, type Change } from './diff.ts';

const exec = promisify(execFile);
const maxBuffer = 8 * 1024 * 1024;
const ignored = new Set(['node_modules', 'vendor', 'dist', 'build']);
const mdPath = /\.(?:md|markdown|mdx)$/i;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24);
const cleanEnv = () => ({ ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined, GIT_INDEX_FILE: undefined, GIT_COMMON_DIR: undefined, GIT_PREFIX: undefined, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1', GH_PAGER: 'cat', LC_ALL: 'C' });

// `listing` says where Markdown comes from: a worktree's Git files, or every file under a plain or nested folder.
export type Workspace = { id: string; root: string; name: string; branch: string; git: boolean; listing: 'git' | 'files' };
export type CodeTarget = { mode: 'code'; source: 'unstaged' | 'commit' | 'pr'; ref: string };
export type Target = CodeTarget | { mode: 'markdown'; path: string };
export type Block = { start: number; end: number; source: string; html: string };
export type Snapshot = { id: string; title: string; description: string; revision: string } & (
  { mode: 'code'; files: Change[]; warning?: string } | { mode: 'markdown'; path: string; source: string; blocks: Block[] }
);

async function run(cmd: 'git' | 'gh', args: string[], cwd: string, signal?: AbortSignal, input?: '') {
  try {
    const child = exec(cmd, args, { cwd, env: cleanEnv(), maxBuffer, timeout: cmd === 'gh' ? 45_000 : 10_000, signal });
    if (input !== undefined) child.child.stdin?.end(input);
    return (await child).stdout;
  } catch (error) {
    const e = error as { code?: string; killed?: boolean; stderr?: string };
    if (e.code === 'ENOENT') throw new Error(`${cmd} is not installed.`);
    if (e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') throw new Error(`${cmd} output is too large for review. Try a smaller change.`);
    if (e.killed || signal?.aborted) throw new Error(`${cmd} did not finish in time or was cancelled.`);
    throw new Error(e.stderr?.trim().slice(0, 1500) || `${cmd} could not load this review target.`);
  }
}
const git = (root: string, args: string[], signal?: AbortSignal, input?: '') => run('git', ['--no-pager', ...args], root, signal, input);
const gh = (root: string, args: string[], signal?: AbortSignal) => run('gh', args, root, signal);
const gitPath = (text: string) => text.replace(/\n$/, '');

async function walk(root: string, depth: number, visit: (dir: string, entries: Awaited<ReturnType<typeof listDirectory>>) => boolean, signal: AbortSignal) {
  const pending = [{ dir: root, level: 0 }];
  for (let i = 0; i < pending.length && i < 1200 && !signal.aborted; i++) {
    const {dir, level} = pending[i]!;
    const entries = await listDirectory(dir);
    if (visit(dir, entries) && level < depth) {
      for (const e of entries) {
        if (pending.length >= 1200) break;
        if (e.isDirectory() && !e.name.startsWith('.') && !ignored.has(e.name)) pending.push({ dir: join(dir, e.name), level: level + 1 });
      }
    }
  }
}
const listDirectory = async (dir: string) => readdir(dir, { withFileTypes: true }).catch(() => []);

// A workspace rooted at `root`. Inside a Git work tree (even below its top level) code review is scoped to `root`;
// below the top level, Markdown is every file in the folder, ignored or not.
async function describe(root: string, name: string, signal: AbortSignal): Promise<Workspace> {
  const top = await git(root, ['rev-parse', '--show-toplevel'], signal).then(out => realpath(gitPath(out))).catch(() => undefined);
  const inside = top !== undefined;
  const branch = !inside ? '' : await git(root, ['symbolic-ref', '--short', '-q', 'HEAD'], signal).then(gitPath)
    .catch(() => git(root, ['rev-parse', '--short', 'HEAD'], signal).then(out => `detached ${gitPath(out)}`))
    .catch(() => 'worktree');
  return { id: digest(root), root, branch, name, git: inside, listing: top === root ? 'git' : 'files' };
}

// The launch folder first, then each top-level entry (symlinked or not) that is a Git worktree root.
export async function discover(cwd: string, signal: AbortSignal): Promise<Workspace[]> {
  cwd = await realpath(cwd);
  const roots = new Map<string, string>();
  for (const e of (await listDirectory(cwd)).sort((a, b) => a.name.localeCompare(b.name))) {
    if (signal.aborted || roots.size >= 32) break;
    if (e.name.startsWith('.') || !(e.isDirectory() || e.isSymbolicLink())) continue;
    const root = await realpath(join(cwd, e.name)).catch(() => undefined);
    if (!root || root === cwd || roots.has(root) || !(await stat(root).catch(() => undefined))?.isDirectory()) continue;
    if (await stat(join(root, '.git')).then(() => true, () => false)) roots.set(root, e.name);
  }
  return Promise.all([[cwd, basename(cwd) || cwd] as const, ...roots].map(([root, name]) => describe(root, name, signal)));
}

const nulList = (input: string) => input.split('\0').filter(Boolean);
const fileCountLimit = 600;
export async function documents(workspace: Workspace, signal: AbortSignal) {
  if (workspace.listing === 'git') {
    const list = await git(workspace.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', ':(glob,icase)**/*.md', ':(glob,icase)**/*.markdown', ':(glob,icase)**/*.mdx'], signal);
    return [...new Set(nulList(list))].sort();
  }
  const found: string[] = [];
  await walk(workspace.root, 7, (dir, entries) => {
    if (dir !== workspace.root && entries.some(e => e.name === '.git')) return false;
    for (const entry of entries) {
      if (found.length >= 4000) return false;
      if (entry.isFile() && !entry.name.startsWith('.') && mdPath.test(entry.name)) found.push(relative(workspace.root, join(dir, entry.name)));
    }
    return true;
  }, signal);
  return found.sort();
}

// Same answer as `documents(workspace).includes(path)`, without listing every document in a large worktree.
async function isDocument(workspace: Workspace, path: string, signal: AbortSignal) {
  if (!mdPath.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return false;
  if (workspace.listing === 'files') return (await documents(workspace, signal)).includes(path);
  const list = await git(workspace.root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', `:(literal)${path}`], signal);
  return nulList(list).includes(path);
}

const within = (root: string, path: string) => {
  const rel = relative(root, path);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
};
async function readWorkingBytes(root: string, path: string, limit: number) {
  const requested = join(root, path);
  const resolved = await realpath(requested).catch(() => undefined);
  if (!resolved || !within(root, resolved) || resolved !== requested) throw new Error('File is missing or is a symbolic link.');
  const handle = await open(resolved, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw new Error('Not a regular file.');
    if (stat.size > limit) throw new Error('File exceeds the review size limit.');
    const buffer = Buffer.alloc(stat.size + 1);
    let n = 0;
    while (n < buffer.length) {
      const {bytesRead} = await handle.read(buffer, n, buffer.length - n, n);
      if (bytesRead === 0) break;
      n += bytesRead;
    }
    if (n !== stat.size) throw new Error('File changed while reading. Refresh to retry.');
    return buffer.subarray(0, n);
  } finally { await handle.close(); }
}
async function readWorkingFile(root: string, path: string, limit: number) {
  const bytes = await readWorkingBytes(root, path, limit);
  if (bytes.includes(0)) throw new Error('Binary file.');
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new Error('File is not UTF-8 text.'); }
}

// Images are inlined as data URIs: the browser can't send the dashboard's bearer token with <img src>.
const imageTypes: Record<string, string> = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.avif': 'image/avif',
};
const imageLimit = 4 * 1024 * 1024, imagesLimit = 12 * 1024 * 1024;
export type ImageSources = ReadonlyMap<string, string>;

/** Workspace-relative path for a Markdown image reference, or undefined for remote, absolute, or escaping ones. */
export function imagePath(document: string, href: string): string | undefined {
  if (/^[a-z][a-z\d+.-]*:|^\/\/|^\//i.test(href)) return undefined;
  let decoded: string;
  try { decoded = decodeURI(href.replace(/[?#].*$/, '')); } catch { return undefined; }
  const path = posix.normalize(posix.join(posix.dirname(document.split(sep).join('/')), decoded));
  return path && path !== '.' && !path.startsWith('../') && path !== '..' && imageTypes[extname(path).toLowerCase()] ? path : undefined;
}

async function loadImages(workspace: Workspace, document: string, source: string): Promise<Map<string, string>> {
  const hrefs = new Set<string>();
  marked.walkTokens(marked.lexer(source, markdownOptions), token => { if (token.type === 'image') hrefs.add(token.href); });
  const images = new Map<string, string>();
  let remaining = imagesLimit;
  for (const href of hrefs) {
    const path = imagePath(document, href);
    if (!path || remaining <= 0) continue;
    try {
      const bytes = await readWorkingBytes(workspace.root, path.split('/').join(sep), Math.min(imageLimit, remaining));
      remaining -= bytes.length;
      images.set(href, `data:${imageTypes[extname(path).toLowerCase()]};base64,${bytes.toString('base64')}`);
    } catch { /* Missing or oversized images render as their alt text. */ }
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
    return `<img src="${src}" alt="${alt}"${title ? ` title="${escapeAttr(title)}"` : ''}>`;
  };
  const plainCode = renderer.code.bind(renderer);
  let budget = 96 * 1024;
  renderer.code = token => {
    const lang = token.lang?.trim().split(/\s+/, 1)[0]?.toLowerCase();
    if (!lang || !/^[\w+-]+$/.test(lang) || !hljs.getLanguage(lang) || token.text.length > Math.min(32 * 1024, budget)) return plainCode(token);
    budget -= token.text.length;
    try {
      const html = hljs.highlight(token.text, { language: lang, ignoreIllegals: true }).value;
      return `<pre><code class="hljs language-${lang}">${html.replace(/\n$/, '')}\n</code></pre>\n`;
    } catch { return plainCode(token); }
  };
  return renderer;
}
const sanitize = (html: string) => sanitizeHtml(html, {
  allowedTags: [...sanitizeHtml.defaults.allowedTags, 'del', 's', 'input', 'img'],
  allowedAttributes: { a: ['href', 'title', 'target', 'rel'], code: ['class'], span: ['class'], ol: ['start'], input: ['type', 'disabled', 'checked'], img: ['src', 'alt', 'title'] },
  allowedClasses: { code: ['hljs', /^language-[\w+-]+$/], span: [/^hljs-[\w-]+$/, /^[\w-]+_+$/, 'image-missing'] },
  allowedSchemes: ['http', 'https', 'mailto'], allowedSchemesByTag: { img: ['data'] }, allowProtocolRelative: false,
  transformTags: {
    a: sanitizeHtml.simpleTransform('a', { target: '_blank', rel: 'noopener noreferrer' }),
    input: (_tag, attrs) => ({ tagName: 'input', attribs: { type: 'checkbox', disabled: '', ...(attrs.checked !== undefined ? {checked: ''} : {}) } }),
  },
  exclusiveFilter: frame => frame.tag === 'a' && !/^(?:https?:\/\/|mailto:)/i.test(frame.attribs.href ?? '') ? 'excludeTag'
    // Only images the renderer inlined survive; raw HTML <img> and remote sources are dropped.
    : frame.tag === 'img' && !/^data:image\//.test(frame.attribs.src ?? ''),
});

export function renderBlocks(source: string, images: ImageSources = new Map()): Block[] {
  const tokens = marked.lexer(source, markdownOptions);
  const options = { ...markdownOptions, renderer: markdownRenderer(images) };
  const blocks: Block[] = [];
  let offset = 0, line = 1;
  for (const token of tokens) {
    const raw = token.raw;
    const at = source.indexOf(raw, offset);
    if (!raw || at < 0) {
      return source.trim() ? [{ start: 1, end: source.trimEnd().split('\n').length, source, html: sanitize(marked.parser(tokens, options)) }] : [];
    }
    line += source.slice(offset, at).split('\n').length - 1;
    const html = token.type === 'space' || token.type === 'def' ? '' : sanitize(marked.parser([token], options));
    if (html.trim()) {
      const text = raw.replace(/\n+$/, '');
      blocks.push({ start: line, end: line + text.split('\n').length - 1, source: text, html });
    }
    line += raw.split('\n').length - 1;
    offset = at + raw.length;
  }
  return blocks;
}

async function codeChanges(workspace: Workspace, target: CodeTarget, signal: AbortSignal): Promise<Omit<Extract<Snapshot, {mode:'code'}>, 'id' | 'mode'>> {
  const {root, branch} = workspace;
  const diffFlags = ['diff', '--raw', '-z', '-p', '--unified=3', '--no-renames', '--no-color', '--no-ext-diff', '--no-textconv', '--relative', '--submodule=short', '--output-indicator-new=+', '--output-indicator-old=-', '--output-indicator-context= '];
  if (target.source === 'unstaged') {
    const [patch, others] = await Promise.all([
      git(root, [...diffFlags, '--'], signal), git(root, ['ls-files', '--others', '--exclude-standard', '-z'], signal),
    ]);
    const files = parseGitDiff(patch);
    if (files.length > fileCountLimit) throw new Error('Too many changed files to review at once.');
    const untracked = nulList(others);
    let remaining = 2 * 1024 * 1024;
    const untrackedSlots = fileCountLimit - files.length;
    for (const path of untracked.slice(0, untrackedSlots)) {
      if (signal.aborted) break;
      try {
        const text = await readWorkingFile(root, path, Math.min(96 * 1024, remaining));
        remaining -= Buffer.byteLength(text);
        const lines = text ? text.replace(/\n$/, '').split('\n') : [];
        const hunks = lines.length ? [{ header: `@@ -0,0 +1,${lines.length} @@`, rows: lines.map((text, i) => ({ kind: 'add' as const, old: null, new: i + 1, text })) }] : [];
        files.push({ path, status: '?', hunks, notice: hunks.length ? undefined : 'Empty untracked file.' });
      } catch (err) { files.push({ path, status: '?', hunks: [], notice: (err as Error).message }); }
    }
    return { title: 'Review unstaged changes', description: 'Working tree against the index, including untracked files. Staged changes aren’t included.', revision: 'index → working tree', files, warning: untracked.length > untrackedSlots ? 'The file list was capped.' : undefined };
  }
  if (target.source === 'commit') {
    const ref = target.ref || 'HEAD';
    const oid = (await git(root, ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], signal)).trim();
    const parents = (await git(root, ['rev-list', '--parents', '-n', '1', oid], signal)).trim().split(' ');
    const base = parents[1] ?? (await git(root, ['hash-object', '-t', 'tree', '--stdin'], signal, '')).trim();
    const files = parseGitDiff(await git(root, [...diffFlags, base, oid, '--'], signal));
    if (files.length > fileCountLimit) throw new Error('Too many changed files to review at once.');
    return { title: `Review commit ${oid.slice(0, 8)}`, description: `${branch} · Compared with the ${parents[1] ? 'first parent' : 'empty tree'}.`, revision: `${base} → ${oid}`, files };
  }

  // Resolve the repository in this worktree using the same selection rules as gh pr view.
  const repo = JSON.parse(await gh(root, ['repo', 'view', '--json', 'nameWithOwner,url'], signal)) as { nameWithOwner: string; url: string };
  const host = new URL(repo.url).hostname;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo.nameWithOwner)) throw new Error('Could not determine the GitHub repository.');
  const number = target.ref;
  if (!/^[1-9]\d{0,9}$/.test(number)) throw new Error('Enter a pull request number.');
  const endpoint = `repos/${repo.nameWithOwner}/pulls/${number}`;
  const get = (...args: string[]) => gh(root, ['api', '--hostname', host, ...args], signal);
  type Pull = { title: string; head: {sha: string}; base: {sha: string}; changed_files: number };
  const pr = JSON.parse(await get(endpoint)) as Pull;
  if (pr.changed_files > fileCountLimit) throw new Error('Too many changed files to review at once.');
  type PullFile = { filename: string; previous_filename?: string; status: string; patch?: string };
  const pages = JSON.parse(await get('--paginate', '--slurp', `${endpoint}/files?per_page=100`)) as PullFile[][];
  const after = JSON.parse(await get(endpoint)) as Pull;
  if (pr.base.sha !== after.base.sha || pr.head.sha !== after.head.sha) throw new Error('The pull request changed while loading. Refresh to retry.');
  // GitHub paths are relative to the repository; keep the ones under this workspace, relative to it.
  const prefix = gitPath(await git(root, ['rev-parse', '--show-prefix'], signal));
  const scoped = (path: string) => path.startsWith(prefix) ? path.slice(prefix.length) : undefined;
  const all = pages.flat();
  const files: Change[] = all.flatMap(f => {
    const path = scoped(f.filename);
    if (path === undefined) return [];
    let hunks = [] as ReturnType<typeof parseHunks>;
    let notice: string | undefined;
    try { if (f.patch) hunks = parseHunks(f.patch); }
    catch { notice = 'GitHub returned an incomplete patch for this file.'; }
    if (!hunks.length && !notice) notice = 'GitHub did not provide a text patch for this file.';
    return [{ path, oldPath: f.previous_filename && (scoped(f.previous_filename) ?? f.previous_filename), status: f.status, hunks, notice }];
  });
  return { title: `PR #${number} · ${pr.title}`, description: `Pull request changes from ${repo.nameWithOwner}${prefix ? ` under ${prefix}` : ''}.`, revision: `${pr.base.sha} → ${pr.head.sha}`, files, warning: all.length !== pr.changed_files ? 'GitHub did not return all changed files.' : undefined };
}

// Highlight.js escapes source text and emits only syntax spans. Balance open spans at each
// newline so multiline tokens keep their color when rendered in separate diff rows.
function highlightedLines(source: string, language: string): string[] {
  const open: string[] = [];
  return hljs.highlight(source, { language, ignoreIllegals: true }).value.replace(/<span class="[\w -]+">|<\/span>|\n/g, token => {
    if (token === '\n') return '</span>'.repeat(open.length) + '\n' + open.join('');
    if (token === '</span>') open.pop(); else open.push(token);
    return token;
  }).split('\n');
}

// Highlighting is the costliest step of a snapshot; yield between chunks so the server keeps answering other requests.
const yieldEvery = 32 * 1024;
async function highlightDiffs(files: Change[], signal: AbortSignal) {
  let budget = 512 * 1024, sinceYield = 0;
  for (const file of files) for (const side of ['new', 'old'] as const) {
    const path = side === 'old' ? file.oldPath ?? file.path : file.path;
    const language = extname(path).slice(1).toLowerCase();
    if (!hljs.getLanguage(language)) continue;
    for (const hunk of file.hunks) {
      const rows = hunk.rows.filter(row => row[side] !== null);
      if (!rows.length || rows.every(row => row.html !== undefined)) continue;
      const source = rows.map(row => row.text).join('\n');
      if (source.length > Math.min(budget, 64 * 1024)) continue;
      budget -= source.length;
      sinceYield += source.length;
      if (sinceYield > yieldEvery) {
        sinceYield = 0;
        await new Promise(resolve => setImmediate(resolve));
        signal.throwIfAborted();
      }
      const lines = highlightedLines(source, language);
      if (lines.length !== rows.length) continue;
      rows.forEach((row, i) => { row.html ??= lines[i]; });
    }
  }
}

// `reuse` returns an already-built snapshot with the same ID, skipping highlighting and rendering.
export async function snapshot(workspace: Workspace, target: Target, signal: AbortSignal, reuse: (id: string) => Snapshot | undefined = () => undefined): Promise<Snapshot> {
  if (target.mode === 'code') {
    if (!workspace.git) throw new Error('Select a Git worktree for code review.');
    const data = await codeChanges(workspace, target, signal);
    const id = digest([workspace.id, target, data]);
    const built = reuse(id);
    if (built) return built;
    let remaining = 24_000;
    for (const file of data.files) {
      let rows = 0;
      file.hunks = file.hunks.filter(hunk => {
        if (hunk.rows.length > remaining || rows + hunk.rows.length > 8_000) {
          file.notice = 'Some hunks exceed the review size limit and aren’t shown.';
          return false;
        }
        remaining -= hunk.rows.length;
        rows += hunk.rows.length;
        return true;
      });
    }
    await highlightDiffs(data.files, signal);
    return { id, mode: 'code', ...data };
  }
  if (!(await isDocument(workspace, target.path, signal))) throw new Error('This document isn’t available in the selected worktree.');
  const source = (await readWorkingFile(workspace.root, target.path, 384 * 1024)).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const images = await loadImages(workspace, target.path, source);
  const id = digest([workspace.id, target, source, [...images.values()].map(digest)]);
  const built = reuse(id);
  if (built) return built;
  const blocks = renderBlocks(source, images);
  return { id, mode: 'markdown', path: target.path, source, blocks, title: 'Review rendered Markdown', description: 'Select a passage or comment on a whole block.', revision: 'working tree' };
}
