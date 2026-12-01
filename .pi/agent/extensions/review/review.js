import { fileInfo, fileTree, findFiles } from './navigation.js';
import { applyUiTheme, choice, defaultUiTheme, osTheme, preferenceKey, readPreferences, uiThemes, writePreference } from './appearance.js';
import { createSessionFetch } from './session.js';

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
const icons = {
  branch:'<circle cx="5" cy="4" r="2"/><circle cx="5" cy="12" r="2"/><circle cx="11" cy="4" r="2"/><path d="M5 6v4m6-4c0 3-3 4-6 4"/>',
  diff:'<path d="m5 4-4 4 4 4m6-8 4 4-4 4M9 2 7 14"/>',
  doc:'<path d="M4 2h5l3 3v9H4zm5 0v4h3M6 8h4M6 11h4"/>',
  folder:'<path d="M2 4h5l1.5 2H14v6H2z"/>',
  panel:'<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M6 3v10"/>',
  rail:'<rect x="2" y="3" width="12" height="10" rx="2"/><path d="M10 3v10"/>',
  search:'<circle cx="7" cy="7" r="4"/><path d="m10 10 3 3"/>',
  sun:'<circle cx="8" cy="8" r="3"/><path d="M8 1v2m0 10v2M1 8h2m10 0h2M3 3l1.5 1.5m7 7L13 13M3 13l1.5-1.5m7-7L13 3"/>',
  chevron:'<path d="m6 4 4 4-4 4"/>',
  refresh:'<path d="M13.5 6a5.6 5.6 0 0 0-9.3-2L2.5 6m0-4v4h4m-4 4a5.6 5.6 0 0 0 9.3 2l1.7-2m0 4v-4h-4"/>',
  comment:'<path d="M13.5 2.5h-11v8h3v3l4-3h4z"/>',
  plus:'<path d="M8 3v10M3 8h10"/>',
  arrow:'<path d="M2 8h11m-4-4 4 4-4 4"/>',
  check:'<path d="m3 8 3 3 7-7"/>',
  close:'<path d="m4 4 8 8m0-8-8 8"/>',
  layers:'<path d="m8 2 6 3-6 3-6-3 6-3zm-6 6 6 3 6-3m-12 3 6 3 6-3"/>',
};
const icon = name => name ? `<svg viewBox="0 0 16 16" aria-hidden="true">${icons[name]}</svg>` : '';
const opt = (value, name, current) => `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(name)}</option>`;
const button = (action, label, symbol, style = 'btn', attrs = '') => `<button type="button" class="${style}" data-act="${action}" ${attrs}>${icon(symbol)}${label}</button>`;
const tag = (text, style = '') => `<span class="tag ${style}">${esc(text)}</span>`;
const tabs = (items, current, action) => items.map(([id, label, symbol]) => button(action, label, symbol, '', `data-value="${id}" aria-pressed="${id === current}"`)).join('');
const where = a => a.kind === 'file' ? `${a.path} · file` : `${a.path} · ${a.kind === 'diff' ? `${a.side} ` : ''}L${a.start}${a.end === a.start ? '' : `–${a.end}`}`;
const capability = location.hash.slice(1);
const sessionFetch = createSessionFetch(capability, { epoch: document.querySelector('meta[name=pi-session]')?.content });
$('context-link').hash = capability;
$('context-link').search = location.search;
$('code-link').hash = $('markdown-link').hash = capability;
// The query is `?<launch folder>[&ws=<worktree>][&md=<doc>]`, so a reload or a shared link reopens the same view.
const [dirPart = '', ...viewParts] = location.search.slice(1).split('&');
const dir = decodeURIComponent(dirPart);
const linkedView = new URLSearchParams(viewParts.join('&'));
if (dir) document.title = `${dir} · ${document.title}`;
const state = {
  workspaces: [], workspace: null, mode: 'code', source: 'unstaged', refs: { commit: 'HEAD', pr: '' },
  docs: [], path: null, current: null, file: null, visited: new Map(), diffMode: 'unified', docMode: 'rendered',
  messages: [], pending: false, loading: false, error: '', selection: null, reattach: null,
};
const markdownThemes = { inherit:'Match UI', cursor:'Cursor Light Modern', paper:'Paper', graphite:'Midnight', mocha:'Catppuccin Mocha' };
const defaultThemes = { theme:defaultUiTheme, markdownTheme:'cursor' };
const textSizes = { small:'Small', normal:'Default', large:'Large', 'extra-large':'Extra large' };
const preferences = { ...readPreferences() };
const folderStates = new Map();
let appearanceDefaults = {};
let controller, toastTimer, selectionTimer, focusBefore;
function savePreference(key, value) {
  if (value === '') delete preferences[key]; else preferences[key] = value;
  writePreference(key, value);
}
const configuredTheme = (key, choices) => choice(choices, appearanceDefaults[key]) || defaultThemes[key];
const uiTheme = () => choice(uiThemes, preferences.theme) || configuredTheme('theme', uiThemes);
const mdTheme = () => choice(markdownThemes, preferences.markdownTheme) || configuredTheme('markdownTheme', markdownThemes);
const wrapLines = () => preferences.wrapLines !== false;
const textSize = () => choice(textSizes, preferences.textSize) || 'normal';
function applyAppearance() {
  applyUiTheme(uiTheme());
  const preview = $('markdown-preview');
  if (preview) preview.dataset.theme = mdTheme();
}
osTheme.addEventListener('change', applyAppearance);
window.addEventListener('storage', event => {
  if (event.key !== preferenceKey && event.key !== null) return;
  const theme = choice(uiThemes, readPreferences().theme);
  if (theme === choice(uiThemes, preferences.theme)) return;
  preferences.theme = theme;
  applyAppearance();
  if ($('theme')) $('theme').value = theme;
});
applyAppearance();
const data = () => state.current?.data;
const drafts = () => state.current?.drafts ?? [];
const activeFile = () => data()?.files?.find(f => f.path === state.file);
const viewed = () => state.visited.get(state.current?.key) ?? new Set();
const selectedPath = () => data()?.mode === 'markdown' ? data().path : activeFile()?.path;
const pendingMessage = () => state.messages.find(m => m.state === 'queued' || m.state === 'running');
const codeMode = () => state.mode === 'code';
const changedPaths = new WeakMap();
const filePaths = () => {
  const snap = data();
  if (!codeMode()) return state.docs;
  if (!snap?.files) return [];
  if (!changedPaths.has(snap)) changedPaths.set(snap, snap.files.map(f => f.path));
  return changedPaths.get(snap);
};
const currentPath = () => codeMode() ? state.file : state.path;
const folderKey = path => JSON.stringify([state.workspace?.id, state.mode, path]);
function connected(text, live) { $('connection').textContent = text; $('signal').dataset.connected = String(live); }
// Requests that only read can be retried safely when a connection stalls.
const readOnly = new Set(['documents', 'snapshot', 'rescan']);
async function api(path, body, signal) {
  let response;
  try {
    response = await sessionFetch(path, { method: body === undefined ? 'GET' : 'POST', retry: body === undefined || readOnly.has(path),
      headers: body === undefined ? {} : {'Content-Type':'application/json'},
      body: body === undefined ? undefined : JSON.stringify(body), signal });
  } catch (error) {
    if (signal?.aborted || !(error instanceof TypeError)) throw error;
    throw new Error('The Pi dashboard is unavailable. Run /review in Pi and reopen its URL.');
  }
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || 'The review request failed.');
  return value;
}
function toast(text) { clearTimeout(toastTimer); $('toast').textContent = text; toastTimer = setTimeout(() => { $('toast').textContent = ''; }, 5200); }
function resetSelection() {
  state.selection = null;
  $('selection').replaceChildren();
  document.querySelectorAll('.preview').forEach(el => el.classList.remove('preview'));
  document.querySelectorAll('.ln[aria-pressed=true]').forEach(el => el.setAttribute('aria-pressed', 'false'));
}
function renderToolbar() {
  const w = state.workspace;
  $('target').innerHTML = `<label class="control">${icon('branch')}<select id="worktree" aria-label="Worktree">${state.workspaces.map(ws => opt(ws.id, ws.name + (ws.branch ? ` / ${ws.branch}` : ' · folder'), w?.id)).join('')}</select></label>
    ${button('rescan', '', 'refresh', 'icon-btn', 'aria-label="Rescan worktrees" title="Rescan worktrees"')}
    ${state.mode === 'code' ? `<label class="control">${icon('layers')}<select id="source" aria-label="Change source">${[['unstaged','Unstaged changes'],['commit','Commit'],['pr','Pull request']].map(([id,label]) => opt(id,label,state.source)).join('')}</select></label>` : ''}
    ${state.mode === 'code' && state.source !== 'unstaged' ? `<form id="ref-form" class="row"><input class="ref" aria-label="${state.source === 'pr' ? 'Pull request number' : 'Commit ref'}" ${state.source === 'pr' ? 'inputmode="numeric" pattern="[1-9][0-9]*" required' : ''} id="ref" maxlength="180" value="${esc(state.refs[state.source])}" placeholder="${state.source === 'pr' ? 'PR number' : 'HEAD'}"><button class="btn" type="submit">Load</button></form>` : ''}`;
  $('code-link').hidden = !!w && !w.git;
  for (const [link, mode] of [[$('code-link'), 'code'], [$('markdown-link'), 'markdown']]) {
    if (state.mode === mode) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
  }
}
$('navigation-controls').innerHTML = `${button('toggle-files','Files','panel','btn','aria-controls="files-panel"')}${button('find-file','Find file','search','btn','title="Find file (Ctrl/⌘+K or /)" aria-keyshortcuts="Control+K Meta+K /"')}${button('toggle-rail','Review','rail','btn','aria-controls="rail-panel"')}`;
$('appearance-control').innerHTML = button('appearance','','sun','icon-btn','aria-label="Appearance" title="Appearance"');
$('files-edge').innerHTML = icon('panel');
$('rail-edge').innerHTML = icon('rail');
function syncFilePanel() {
  const hidden = preferences.filesHidden === true;
  $('layout').toggleAttribute('data-files-hidden', hidden);
  $('files-panel').hidden = hidden;
  const toggle = $('navigation-controls').querySelector('[data-act=toggle-files]');
  toggle.setAttribute('aria-expanded', String(!hidden));
  toggle.title = hidden ? 'Show file panel' : 'Hide file panel';
  $('files-edge').hidden = !hidden;
}
syncFilePanel();
// The draft count stays on the toggle so collapsing the panel doesn't hide pending drafts.
function syncRailPanel() {
  const hidden = preferences.railHidden === true, count = drafts().length;
  $('layout').toggleAttribute('data-rail-hidden', hidden);
  $('rail-panel').hidden = hidden;
  const toggle = $('navigation-controls').querySelector('[data-act=toggle-rail]');
  toggle.setAttribute('aria-expanded', String(!hidden));
  toggle.title = hidden ? 'Show review panel' : 'Hide review panel';
  $('rail-edge').hidden = !hidden;
  toggle.innerHTML = `${icon('rail')}Review${count ? ` ${tag(String(count), 'amber')}` : ''}`;
}
syncRailPanel();
function pathLabel(path, withDir) {
  const {dir, name} = fileInfo(path);
  return `<span class="file-label"><span>${esc(name)}</span>${withDir && dir ? `<small>${esc(dir)}</small>` : ''}</span>`;
}
let fillFolder = () => {};
let lastTree = { paths: null, tree: null };
const treeFor = paths => lastTree.paths === paths ? lastTree.tree : (lastTree = { paths, tree: fileTree(paths) }).tree;
function renderSidebar() {
  const w = state.workspace, paths = filePaths(), current = currentPath();
  const scroll = $('files')?.scrollTop ?? 0;
  const focus = $('sidebar').contains(document.activeElement) ? document.activeElement.dataset : undefined;
  const counts = new Map();
  const seen = viewed();
  const list = preferences.fileView === 'list';
  drafts().forEach(d => counts.set(d.anchor.path, (counts.get(d.anchor.path) ?? 0) + 1));
  const file = (path, withDir) => `<button type="button" class="file-row" data-act="file" data-value="${esc(path)}" aria-current="${current === path}" title="${esc(path)}">${icon('doc')}${pathLabel(path, withDir)}${counts.has(path) ? `<span class="count" title="Draft comments">${counts.get(path)}</span>` : codeMode() && seen.has(path) ? `<span class="check" title="Viewed">${icon('check')}</span>` : ''}</button>`;
  // Collapsed folders render their contents when first opened, so large trees stay cheap to draw.
  const grouped = (node, depth) => [...node.folders.values()].map(folder => {
    const expanded = folderStates.get(folderKey(folder.path)) ?? (depth === 0 || current?.startsWith(folder.path));
    return `<details ${expanded ? 'open' : ''}><summary data-act="folder" data-value="${esc(folder.path)}" data-depth="${depth}" title="${esc(folder.path)}">${icon('chevron')}${icon('folder')}<span>${esc(folder.name)}</span></summary><div class="folder-items" ${expanded ? '' : 'data-lazy'}>${expanded ? grouped(folder, depth + 1) : ''}</div></details>`;
  }).join('') + node.files.map(({path}) => file(path, false)).join('');
  const tree = list ? undefined : treeFor(paths);
  fillFolder = (path, depth, items) => {
    let node = tree;
    for (const part of path.split('/').slice(0, -1)) node = node?.folders.get(part);
    if (node) items.innerHTML = grouped(node, depth + 1);
    items.removeAttribute('data-lazy');
  };
  const rows = list ? paths.map(path => file(path, true)).join('') : grouped(tree, 0);
  $('sidebar').innerHTML = `<div class="file-panel-head"><div class="label-row">${button('toggle-files','','panel','icon-btn','aria-label="Hide file panel" title="Hide file panel" aria-controls="files-panel" aria-expanded="true"')}<div class="label">${codeMode() ? 'Changed files' : 'Documents'} · ${paths.length}</div></div><div class="tabs" aria-label="File navigator view">${tabs([['tree','Tree',null], ['list','List',null]], list ? 'list' : 'tree', 'file-view')}</div></div>
    <nav class="file-nav" id="files" aria-label="Files">${rows || '<span class="hint">No files to show</span>'}</nav>
    <div class="sidebar-note"><strong>${w?.git ? 'Worktree' : 'Folder'}</strong><br>${esc(w?.root)}${codeMode() && data() ? `<br>${seen.size} of ${paths.length} viewed` : ''}</div>`;
  $('files').scrollTop = scroll;
  if (focus?.act) [...$('sidebar').querySelectorAll('[data-act]')].find(el => el.dataset.act === focus.act && el.dataset.value === focus.value)?.focus({preventScroll:true});
}
function renderRail() {
  const count = drafts().length, stale = drafts().filter(d => d.stale).length;
  const message = state.messages.at(-1);
  const busy = !!pendingMessage();
  syncRailPanel();
  $('rail').innerHTML = `<div class="rail-head"><h2>Review to Pi</h2>${tag(`${count} ${count === 1 ? 'draft' : 'drafts'}`, count ? 'amber' : '')}${button('toggle-rail','','rail','icon-btn','aria-label="Hide review panel" title="Hide review panel" aria-controls="rail-panel" aria-expanded="true"')}</div>
    <p class="hint">Drafts stay in this Pi session. Nothing is posted to GitHub.</p>
    ${stale ? `<div class="snap-alert">${stale} ${stale === 1 ? 'draft needs' : 'drafts need'} reattaching or removing before sending.</div>` : ''}
    <div class="thread-list">${drafts().map(d => `<div class="thread-summary"><button type="button" class="thread-item" data-act="jump" data-value="${d.id}"><span class="thread-title"><strong>${esc(where(d.anchor))}</strong>${tag(d.stale ? 'Stale' : 'Draft', d.stale ? 'stale' : 'amber')}</span><span class="thread-body">${esc(d.body)}</span></button>
      ${d.stale && !hasPath(d.anchor.path) ? button('delete', 'Remove draft', null, 'ghost', `data-value="${d.id}"`) : ''}</div>`).join('') || '<p class="hint">Add a comment on a line, a passage, or a whole file.</p>'}</div>
    <div class="actions">${button('submit','Submit review','arrow','btn primary', (!data() || busy || stale || state.pending) ? 'disabled' : '')}${button('ask','Ask Pi','comment','btn', !selectedPath() || busy || state.pending ? 'disabled' : '')}<p class="hint">${busy ? 'Pi is working on your last message.' : 'Sends to the Pi session that opened this review.'}</p></div>
    ${message ? `<div class="preview-msg" aria-live="polite"><span class="label">${esc(message.kind === 'ask' ? 'Question' : 'Review')} · ${esc(message.state)}</span><p>${esc(message.title)}</p>${button('messages','View conversation',null,'ghost')}</div>` : ''}`;
}
function hasPath(path) { return data()?.mode === 'markdown' ? data().path === path : !!data()?.files?.some(f => f.path === path); }
function inline(list) {
  return list.map(d => `<div class="inline-thread"><div class="comment-card" id="thread-${d.id}" tabindex="-1">
    <div class="person"><span class="avatar">Y</span><strong>You</strong>${tag(d.stale ? 'Stale' : 'Draft', d.stale ? 'stale' : 'amber')}</div>
    ${d.stale && d.quote ? `<blockquote>${esc(d.quote)}</blockquote>` : ''}<p>${esc(d.body)}</p>
    <div class="comment-foot"><span>${esc(where(d.anchor))}</span><div class="row">${d.stale ? button('reattach','Reattach',null,'ghost',`data-value="${d.id}"`) : ''}${button('edit','Edit',null,'ghost',`data-value="${d.id}"`)}${button('delete','Remove',null,'ghost',`data-value="${d.id}"`)}</div></div>
    </div></div>`).join('');
}
function gutter(side, line) {
  return line === null ? '<span></span>' : button('line', line, null, 'ln', `data-side="${side}" data-value="${line}" aria-label="Select ${side} line ${line}" title="Select line · Shift-click for a range" aria-pressed="false"`);
}
function align(rows) {
  const pairs = [];
  for (let i = 0; i < rows.length;) {
    if (rows[i].kind === 'context') { pairs.push([rows[i], rows[i]]); i++; continue; }
    const before = [], after = [];
    while (i < rows.length && rows[i].kind !== 'context') { const row = rows[i++]; (row.kind === 'del' ? before : after).push(row); }
    for (let j = 0; j < Math.max(before.length, after.length); j++) pairs.push([before[j], after[j]]);
  }
  return pairs;
}
function renderDiff(file, comments) {
  const anchored = comments.filter(d => !d.stale && d.anchor.kind === 'diff');
  const highlighted = (row, side) => anchored.some(({anchor:a}) => a.side === side && row[side] !== null && row[side] >= a.start && row[side] <= a.end);
  const end = (row, side) => row ? anchored.filter(({anchor:a}) => a.side === side && row[side] === a.end) : [];
  const body = r => `<span class="sign">${r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span><code class="source">${r.html ?? esc(r.text)}</code>`;
  const half = (r, side) => r ? `<div class="half ${r.kind} ${highlighted(r,side) ? 'active' : ''}">${gutter(side,r[side])}${body(r)}</div>` : '<div class="half"></div>';
  return `<div class="diff"><div class="diff-content">${file.notice ? `<p class="empty-file hint">${esc(file.notice)}</p>` : ''}${file.hunks.map(h => `<div class="hunk">${esc(h.header)}</div>` + (state.diffMode === 'split' ? align(h.rows).map(([a,b]) => `<div class="split-row">${half(a,'old')}${half(b,'new')}</div>${inline([...end(a,'old'), ...end(b,'new')])}`).join('') : h.rows.map(r => `<div class="diff-row ${r.kind} ${highlighted(r,'old') || highlighted(r,'new') ? 'active' : ''}">${gutter('old',r.old)}${gutter('new',r.new)}${body(r)}</div>${inline([...end(r,'old'), ...end(r,'new')])}`).join(''))).join('')}</div></div>`;
}
function renderDocument(doc, comments) {
  const anchors = comments.filter(d => !d.stale && d.anchor.kind === 'markdown');
  if (state.docMode === 'source') return `<div class="markdown-preview" id="markdown-preview" data-theme="${mdTheme()}"><pre class="source-doc">${esc(doc.source)}</pre>${inline(anchors)}</div>`;
  return `<div class="markdown-preview" id="markdown-preview" data-theme="${mdTheme()}"><article class="document">${doc.blocks.map((block,i) => {
    const here = anchors.filter(d => d.anchor.start === block.start && d.anchor.end === block.end);
    return `<div class="doc-block ${here.length ? 'annotated' : ''}" data-block="${i}">${button('block','','plus','icon-btn block-add',`data-value="${i}" aria-label="Comment on block at line ${block.start}" title="Comment on block"`)}<div class="block-content">${block.html}</div></div>${inline(here)}`;
  }).join('') || '<p class="hint">No rendered Markdown in this file.</p>'}</article></div>`;
}
function markPassages() {
  if (state.mode !== 'markdown' || state.docMode !== 'rendered') return;
  const byBlock = new Map();
  for (const d of drafts()) {
    if (d.stale || d.anchor.kind !== 'markdown' || !d.anchor.selection) continue;
    const i = data().blocks.findIndex(b => b.start === d.anchor.start && b.end === d.anchor.end);
    if (!byBlock.has(i)) byBlock.set(i, []);
    byBlock.get(i).push(d.anchor.selection);
  }
  for (const [i, quotes] of byBlock) {
    const parent = document.querySelector(`[data-block="${i}"] .block-content`);
    if (!parent) continue;
    for (const quote of quotes) {
      const walk = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
      const nodes = [];
      let node, text = '';
      while ((node = walk.nextNode())) { nodes.push([node, text.length]); text += node.data; }
      const start = text.indexOf(quote);
      if (start < 0) continue;
      // Mark overlapping text nodes independently to preserve emphasis, links, and block structure.
      for (const [node, pos] of nodes) {
        const a = Math.max(0, start - pos), b = Math.min(node.length, start + quote.length - pos);
        if (a >= b || node.parentElement.closest('mark')) continue;
        const range = document.createRange();
        range.setStart(node,a); range.setEnd(node,b);
        const mark = document.createElement('mark'); mark.className = 'doc-quote'; range.surroundContents(mark);
      }
    }
  }
}
function renderMain() {
  const snap = data(), code = state.mode === 'code', file = activeFile(), path = selectedPath(), w = state.workspace;
  const comments = drafts().filter(d => d.anchor.path === path);
  const rows = file?.hunks.flatMap(h => h.rows) ?? [];
  const pinned = code && state.source !== 'unstaged';
  const title = snap?.title ?? (code ? 'Review code changes' : 'Review rendered Markdown');
  const reattachHint = state.reattach ? `<div class="snap-alert row">Select a new ${code ? 'line or range' : 'block or passage'} for the stale draft. ${button('cancel-reattach','Cancel',null,'ghost')}</div>` : '';
  const empty = state.loading ? 'Loading review…' : state.error || (snap ? 'This worktree has no changes for this target.' : code ? 'Enter a commit ref or pull request number, then select Load.' : 'No Markdown documents found.');
  $('main').innerHTML = `<div class="main-inner"><div class="crumb">${icon('folder')}<strong>${esc(w?.name)}</strong>${w?.branch ? ` / ${esc(w.branch)}` : ''}${tag(code ? 'Code review' : 'Markdown review')}</div>
    <div class="hero"><div><h1>${esc(title)}</h1><p>${esc(snap?.description)}</p>${snap ? `<div class="revisions"><code title="${esc(snap.revision)}">${esc(snap.revision.replace(/[\da-f]{40,64}/gi, x => x.slice(0,8)))}</code></div>` : ''}</div>
    <div class="controls">${pinned && snap ? tag('Pinned snapshot') : ''}${button('refresh','Refresh','refresh','btn',state.loading || state.pending ? 'disabled' : '')}</div></div>
    ${snap?.warning ? `<div class="snap-alert">${esc(snap.warning)}</div>` : ''}${reattachHint}
    ${snap && path ? `<section class="card" aria-label="${esc(path)}" data-text-size="${textSize()}" ${wrapLines() ? '' : 'data-no-wrap'}><div class="card-bar"><div class="file-meta">${icon('doc')}<strong>${esc(file?.oldPath ? file.oldPath + ' → ' + path : path)}</strong>${code ? `<span class="plus">+${rows.filter(r=>r.kind === 'add').length}</span><span class="minus">−${rows.filter(r=>r.kind === 'del').length}</span>` : ''}</div>
      <div class="controls">${code ? button('viewed',viewed().has(path) ? 'Viewed' : 'Mark viewed','check','ghost',`aria-pressed="${viewed().has(path)}"`) : ''}<div class="tabs" aria-label="File view">${code ? tabs([['unified','Unified'],['split','Split']],state.diffMode,'diff-mode') : tabs([['rendered','Rendered'],['source','Source']],state.docMode,'doc-mode')}</div><label class="control wrap-control"><input type="checkbox" id="wrap-lines" ${wrapLines() ? 'checked' : ''}> Wrap lines</label><label class="control text-size-control">Text size <select id="text-size">${Object.entries(textSizes).map(([size,label]) => opt(size,label,textSize())).join('')}</select></label></div></div>
      <div class="note-bar"><span>${code ? 'Select a line number · <kbd>Shift</kbd> + click extends the range' : state.docMode === 'rendered' ? 'Select text to comment · Or use + beside a block' : 'Source preview · Switch to Rendered to annotate passages'}</span>${button('file-comment','File comment','comment','ghost')}</div>
      ${code ? renderDiff(file, comments) : renderDocument(snap, comments)}${inline(comments.filter(d => d.stale || d.anchor.kind === 'file'))}</section>` : `<div class="card empty-state" role="status">${esc(empty)}</div>`}
    <footer>Local to this Pi session · Read-only review browser</footer></div>`;
  if (snap) markPassages();
}
function render() { renderSidebar(); renderMain(); renderRail(); }

function quoteFor(anchor, snap = data()) {
  if (!snap) return undefined;
  if (anchor.kind === 'file') return hasPath(anchor.path) ? '' : undefined;
  if (anchor.kind === 'markdown' && snap.mode === 'markdown' && anchor.path === snap.path) {
    return snap.blocks.find(b => b.start === anchor.start && b.end === anchor.end)?.source.slice(0,4000);
  }
  if (anchor.kind === 'diff' && snap.mode === 'code') {
    const rows = snap.files.find(f => f.path === anchor.path)?.hunks.flatMap(h => h.rows.filter(r => r[anchor.side] >= anchor.start && r[anchor.side] <= anchor.end));
    if (rows?.length === anchor.end - anchor.start + 1 && rows.length <= 100) return rows.map(r => r.text).join('\n').slice(0,4000);
  }
  return undefined;
}
function reconcile(d) {
  if (d.snapshot === data().id) return d;
  const quote = quoteFor(d.anchor);
  return quote !== undefined && quote === d.quote && quote.length < 4000 ? { ...d, snapshot: data().id } : { ...d, stale: true };
}
// `keep` leaves the current view on screen, dimmed and inert, until the next one is ready.
async function load({ refresh = false, documents = false, keep = refresh } = {}) {
  if (state.pending) return;
  controller?.abort();
  controller = new AbortController();
  const { signal } = controller;
  const previous = state.current?.data.id;
  const kept = keep && !!state.current;
  state.current = null;
  state.error = '';
  state.loading = true;
  state.reattach = null;
  resetSelection();
  if (kept) busy(true); else render();
  const w = state.workspace;
  if (!w) return;
  try {
    // A remembered document loads alongside the document list instead of after it.
    const fetchSnapshot = target => (!refresh && takePrefetch(w, target)) || api('snapshot', {workspace:w.id, target, cached:!refresh}, signal);
    const early = state.mode === 'markdown' && state.path && (documents || refresh) ? Object.assign(fetchSnapshot(currentTarget()), {path: state.path}) : undefined;
    early?.catch(() => {});
    if (state.mode === 'markdown' && (documents || refresh)) {
      state.docs = await api('documents', {workspace:w.id, fresh:!!refresh}, signal);
      if (signal.aborted) return;
      if (!state.docs.includes(state.path)) state.path = state.docs[0] ?? null;
    }
    syncView();
    const target = currentTarget();
    if (!target) return;
    const result = await (early && state.path === early.path ? early : fetchSnapshot(target));
    if (signal.aborted) return;
    state.current = result;
    const snap = result.data;
    if (snap.mode === 'code' && !snap.files.some(f => f.path === state.file)) state.file = snap.files[0]?.path;
    result.drafts = result.drafts.map(reconcile);
    if (refresh) toast(previous === snap.id ? 'Snapshot is up to date.' : 'Snapshot refreshed.');
    // A remembered snapshot shows at once; confirm it against the worktree right after.
    if (result.cached) queueMicrotask(() => void sync());
  } catch (error) {
    if (!signal.aborted) state.error = error.message;
  } finally {
    if (!signal.aborted) {
      state.loading = false;
      busy(false);
      render();
      $('finder')?.dispatchEvent(new Event('input'));
    }
  }
}
function busy(on) {
  $('main').inert = on;
  if (on) $('main').setAttribute('aria-busy', 'true'); else $('main').removeAttribute('aria-busy');
}
// Hovering a document starts loading it, so the click usually finds it ready.
const prefetched = new Map();
const prefetchKey = (w, target) => target.mode === 'markdown' ? `${w.id}\0${target.path}` : undefined;
function prefetch(path) {
  const w = state.workspace, target = { mode: 'markdown', path };
  const key = prefetchKey(w, target);
  if (!w || codeMode() || path === state.path || prefetched.has(key)) return;
  const request = api('snapshot', {workspace:w.id, target, cached:true});
  request.catch(() => prefetched.delete(key));
  prefetched.set(key, request);
  if (prefetched.size > 6) prefetched.delete(prefetched.keys().next().value);
  setTimeout(() => { if (prefetched.get(key) === request) prefetched.delete(key); }, 15_000);
}
function takePrefetch(w, target) {
  const key = prefetchKey(w, target), request = key && prefetched.get(key);
  if (request) prefetched.delete(key);
  return request;
}
$('sidebar').addEventListener('pointerover', e => {
  const row = e.target.closest?.('.file-row[data-act=file]');
  if (row) prefetch(row.dataset.value);
});
function currentTarget() {
  const target = state.mode === 'code' ? { mode: 'code', source: state.source, ref: state.refs[state.source] ?? '' } : { mode: 'markdown', path: state.path };
  return (target.mode === 'markdown' ? !target.path : target.source === 'pr' && !target.ref) ? undefined : target;
}
// Unstaged changes and Markdown follow the worktree; commits and PRs update when Pi finishes a message.
const followsWorktree = () => state.mode === 'markdown' || state.source === 'unstaged';
let syncing = false;
const userBusy = () => state.loading || state.pending || state.reattach || state.selection || $('dialog').open || !!getSelection()?.toString();
async function sync() {
  const current = state.current, w = state.workspace, target = currentTarget();
  if (syncing || !current || !w || !target || document.hidden || userBusy()) return;
  syncing = true;
  try {
    const result = await api('snapshot', {workspace:w.id, target, known:current.data.id});
    if (state.current !== current || result.unchanged || result.data.id === current.data.id || userBusy()) return;
    const snap = result.data;
    if (snap.mode === 'code' && !snap.files.some(f => f.path === state.file)) state.file = snap.files[0]?.path;
    const before = current.drafts.filter(d => d.stale).length;
    state.current = result;
    result.drafts = result.drafts.map(reconcile);
    const stale = state.current.drafts.filter(d => d.stale).length;
    render();
    if (stale > before) toast(`${stale} ${stale === 1 ? 'draft needs' : 'drafts need'} reattaching after the file changed.`);
  } catch {
    // A later tick or Refresh retries; the connection status reports outages.
  } finally { syncing = false; }
}
setInterval(() => { if (followsWorktree()) void sync(); }, 3000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void sync(); });
function fileAnchor() { return { kind: 'file', path: selectedPath() }; }
function mdAnchor(index, selection = '') {
  const block = data().blocks[index];
  return { kind: 'markdown', path: data().path, start: block.start, end: block.end, selection: selection.slice(0,4000) };
}
async function persist(list) {
  const current = state.current;
  const {version} = await api('drafts', { snapshot: current.data.id, version: current.version, drafts: list.map(({stale, ...d}) => d) });
  current.version = version;
  current.drafts = list;
}
function modal(title, content) {
  const dialog = $('dialog');
  if (!dialog.open) focusBefore = document.activeElement;
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${button('close','','close','icon-btn','aria-label="Close dialog"')}</div>${content}`;
  dialog.setAttribute('aria-labelledby','dialog-title');
  if (!dialog.open) dialog.showModal();
  dialog.querySelector('textarea')?.focus();
}
$('dialog').addEventListener('close', () => { if (focusBefore?.isConnected) focusBefore.focus(); });
function openAppearance() {
  const setting = (key, label, choices) => {
    const configured = configuredTheme(key, choices);
    const selected = choice(choices, preferences[key]);
    return `<label for="${key}">${label}</label><select class="ref" id="${key}">${opt('', `Pi default (${choices[configured]})`, selected)}${Object.entries(choices).map(([value, text]) => opt(value, text, selected)).join('')}</select>`;
  };
  modal('Appearance', `<div class="appearance-settings">${setting('theme', 'Interface theme', uiThemes)}${setting('markdownTheme', 'Markdown preview theme', markdownThemes)}<p>The Markdown theme only affects the document preview. Browser choices apply to this review URL.</p></div>`);
  $('theme').focus();
}
function openFile(path) {
  resetSelection(); state.reattach = null;
  const parts = fileInfo(path).dir.split('/').slice(0, -1);
  let folder = '';
  for (const part of parts) {
    folder += `${part}/`;
    folderStates.set(folderKey(folder), true);
  }
  if (codeMode()) { state.file = path; render(); }
  else if (state.path !== path || !data()) {
    state.path = path;
    for (const row of $('sidebar').querySelectorAll('.file-row[aria-current]')) row.setAttribute('aria-current', String(row.dataset.value === path));
    void load({keep:true});
  }
  else renderSidebar();
}
function openFinder() {
  modal(codeMode() ? 'Find changed file' : 'Find Markdown document', `<input class="ref finder-input" id="finder" role="combobox" aria-label="Fuzzy find file" aria-autocomplete="list" aria-expanded="true" aria-controls="finder-results" autocomplete="off" maxlength="256" placeholder="Type part of a file name or path…"><div class="finder-results" id="finder-results" role="listbox" aria-label="Matching files"></div><div class="finder-footer"><span id="finder-status" role="status"></span><span><kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to open</span></div>`);
  const input = $('finder'), list = $('finder-results');
  let results = [], active = 0;
  function select(index, scroll = false) {
    list.children[active]?.setAttribute('aria-selected', 'false');
    active = index;
    const option = list.children[active];
    if (!option) { input.removeAttribute('aria-activedescendant'); return; }
    option.setAttribute('aria-selected', 'true');
    input.setAttribute('aria-activedescendant', option.id);
    if (scroll) option.scrollIntoView({block:'nearest'});
  }
  function refresh() {
    const matches = findFiles(filePaths(), input.value, currentPath());
    results = matches.slice(0, 100);
    list.innerHTML = results.map((path, index) => `<div class="finder-option" id="finder-option-${index}" role="option" aria-selected="false" data-index="${index}" title="${esc(path)}">${icon('doc')}${pathLabel(path, true)}</div>`).join('');
    $('finder-status').textContent = !matches.length ? 'No matching files' : matches.length > results.length ? `${results.length} of ${matches.length} matches` : `${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`;
    list.scrollTop = 0;
    select(0);
  }
  function choose(index) {
    if (state.pending || results[index] === undefined) return;
    focusBefore = null;
    $('dialog').close();
    openFile(results[index]);
    $('main').focus();
  }
  input.addEventListener('input', refresh);
  input.addEventListener('keydown', event => {
    if (event.isComposing || !results.length) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      select(Math.min(results.length - 1, Math.max(0, active + (event.key === 'ArrowDown' ? 1 : -1))), true);
    } else if (event.key === 'Enter') {
      event.preventDefault(); choose(active);
    }
  });
  list.addEventListener('click', event => {
    const option = event.target.closest('[data-index]');
    if (option) choose(Number(option.dataset.index));
  });
  refresh(); input.focus();
}
$('dialog').addEventListener('cancel', e => { if (state.pending) e.preventDefault(); });
function formContent(anchor, quote, label, action, initial = '', required = true) {
  return `<form id="compose">${anchor ? `<div class="composer-anchor"><strong>${esc(where(anchor))}</strong>${quote ? `<pre>${esc(quote)}</pre>` : ''}</div>` : ''}
    <label for="body">${esc(label)}</label><textarea id="body" maxlength="4000" ${required ? 'required' : ''}>${esc(initial)}</textarea><p id="form-error" class="form-error" role="alert" hidden></p><div class="dialog-actions">${button('close','Cancel',null,'ghost')}<button class="btn primary" type="submit">${esc(action)}</button></div></form>`;
}
function onForm(action) {
  $('compose').addEventListener('submit', async event => {
    event.preventDefault();
    if (state.pending) return;
    const field = $('body'), value = field.value.trim();
    if (!value && field.required) return;
    await writeAction(() => action(value));
  });
}
async function writeAction(action) {
  if (state.pending) return;
  state.pending = true;
  const submit = $('compose')?.querySelector('button[type=submit]');
  if (submit) submit.disabled = true;
  try {
    await action();
    state.pending = false;
    $('dialog').close();
    resetSelection();
    render();
  } catch (error) {
    const err = $('form-error');
    if (err) { err.hidden = false; err.textContent = error.message; }
    else toast(error.message);
  } finally {
    state.pending = false;
    if (submit?.isConnected) submit.disabled = false;
    renderRail();
  }
}
function composer(anchor, kind = 'draft', original) {
  if (!anchor.path) return;
  const quote = original?.quote ?? quoteFor(anchor);
  if (quote === undefined) { toast('Select adjacent lines on one side of the diff (up to 100).'); return; }
  if (state.reattach && !original && kind !== 'ask') { confirmReattach(anchor, quote); return; }
  const ask = kind === 'ask';
  modal(ask ? 'Ask Pi' : original ? 'Edit draft' : 'Add review comment', formContent(anchor, anchor.selection || quote, ask ? 'Question for Pi' : 'Comment', ask ? 'Send question' : original ? 'Save draft' : 'Add draft', original?.body));
  onForm(async body => {
    if (ask) await send('ask', body, anchor);
    else {
      const draft = original ? { ...original, body } : { id: crypto.randomUUID(), snapshot: data().id, anchor, quote, body };
      await persist(original ? drafts().map(d => d.id === original.id ? draft : d) : [...drafts(), draft]);
      toast(original ? 'Draft updated.' : 'Draft added.');
    }
  });
}
async function send(kind, note, anchor) {
  if (kind === 'review') await persist(drafts());
  const {message,version} = await api('send',{ kind, note, anchor, version: state.current.version, snapshot: data().id });
  if (kind === 'review') { state.current.drafts = []; state.current.version = version; }
  state.messages = [...state.messages.filter(m => m.id !== message.id), message];
  toast(kind === 'ask' ? 'Question queued for Pi.' : 'Review queued for Pi.');
}
function submitReview() {
  const list = drafts();
  if (list.some(d => d.stale)) return;
  modal('Submit review to Pi', `<p>${list.length ? `Send ${list.length} ${list.length === 1 ? 'comment' : 'comments'} in one message.` : 'Send an overall review note.'}</p>${list.length ? `<ul class="summary-list">${list.map(d => `<li>${esc(where(d.anchor))}</li>`).join('')}</ul>` : ''}${formContent(null,null,list.length ? 'Overall note (optional)' : 'Overall note','Send to Pi','',!list.length)}`);
  onForm(note => send('review', note));
}
function confirmReattach(anchor, quote) {
  const old = state.reattach;
  if (anchor.path !== old.anchor.path) { toast('Select a replacement in the same file.'); return; }
  modal('Reattach draft', `<p>Confirm the replacement before attaching your draft to the new snapshot.</p><div class="composer-anchor"><strong>Original · ${esc(where(old.anchor))}</strong><pre>${esc(old.anchor.selection || old.quote)}</pre></div>${formContent(anchor,anchor.selection || quote,'Comment','Reattach draft',old.body)}`);
  onForm(async body => {
    await persist(drafts().map(d => d.id === old.id ? { id: d.id, snapshot: data().id, anchor, quote, body } : d));
    state.reattach = null;
    toast('Draft reattached.');
  });
}
function paintMessages() {
  if (!$('conversation')) return;
  $('conversation').innerHTML = [...state.messages].reverse().map(m => `<section class="conversation-item"><div class="rail-head"><strong>${esc(m.target)}</strong>${tag(m.state,m.state === 'answered' ? 'sent' : 'amber')}</div><p>${esc(m.title)}</p>${m.reply ? `<div class="agent-reply">${esc(m.reply)}</div>` : ''}</section>`).join('');
}
function selectLines(btn, shift, keyboard) {
  const side = btn.dataset.side, n = Number(btn.dataset.value);
  const origin = shift && state.selection?.anchor.side === side ? state.selection.origin : n;
  const start = Math.min(n,origin), end = Math.max(n,origin);
  resetSelection();
  const anchor = { kind: 'diff', path: state.file, side, start, end };
  if (quoteFor(anchor) === undefined) { toast('Select adjacent lines on one side of the diff (up to 100).'); return; }
  document.querySelectorAll(`.ln[data-side="${side}"]`).forEach(el => {
    if (Number(el.dataset.value) < start || Number(el.dataset.value) > end) return;
    el.setAttribute('aria-pressed','true'); el.parentElement.classList.add('preview');
  });
  state.selection = { anchor, origin, element: btn };
  showSelection(btn.getBoundingClientRect(), true);
  if (keyboard) $('selection').querySelector('button')?.focus({preventScroll:true});
}
function showSelection(rect, code) {
  $('selection').innerHTML = `<div class="selection-tools">${button('selection-comment',state.reattach ? 'Reattach here' : 'Comment','plus')}${state.reattach ? '' : button('selection-ask','Ask Pi','comment','ghost',pendingMessage() ? 'disabled' : '')}</div>`;
  const tool = $('selection').firstElementChild, area = tool.getBoundingClientRect();
  const x = code ? rect.right + 7 : rect.left, y = code ? rect.bottom + 4 : rect.top - area.height - 5;
  tool.style.left = `${Math.max(8, Math.min(innerWidth-area.width-8, x))}px`;
  tool.style.top = `${Math.max(6, Math.min(innerHeight-area.height-6, y))}px`;
}
function collectSelection() {
  if (state.mode !== 'markdown' || state.docMode !== 'rendered' || !data() || $('dialog').open) return;
  resetSelection();
  const sel = getSelection();
  const nearest = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest('.block-content')?.parentElement;
  const start = nearest(sel?.anchorNode), end = nearest(sel?.focusNode), quote = sel?.toString().trim();
  if (!quote || !start || start !== end || sel.rangeCount !== 1) return;
  state.selection = { anchor: mdAnchor(Number(start.dataset.block), quote) };
  showSelection(sel.getRangeAt(0).getBoundingClientRect(), false);
}
$('selection').addEventListener('mousedown', e => e.preventDefault());
$('selection').addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  const el = state.selection?.element;
  resetSelection();
  el?.focus({preventScroll:true});
});
document.addEventListener('selectionchange', () => { clearTimeout(selectionTimer); selectionTimer = setTimeout(collectSelection, 100); });
window.addEventListener('scroll', () => {
  const el = state.selection?.element;
  if (el?.isConnected) {
    const rect = el.getBoundingClientRect();
    if (rect.bottom > 0 && rect.top < innerHeight) showSelection(rect,true);
    else $('selection').replaceChildren();
  } else $('selection').replaceChildren();
}, {passive:true});
document.addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || $('dialog').open || state.pending) return;
  const chord = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k';
  const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest?.('input, textarea, select, [contenteditable]');
  if (chord || slash) { e.preventDefault(); openFinder(); }
});
document.addEventListener('submit', e => {
  if (e.target.id !== 'ref-form') return;
  e.preventDefault();
  state.refs[state.source] = $('ref').value.trim();
  void load();
});
// Each worktree reopens in the mode (and document) it was last viewed in.
const savedViews = () => preferences.views && typeof preferences.views === 'object' ? preferences.views : {};
function syncView() {
  const w = state.workspace;
  if (!w) return;
  const markdown = state.mode === 'markdown';
  const { [w.id]: previous, ...others } = savedViews();
  const path = (markdown ? state.path : null) ?? (typeof previous?.path === 'string' ? previous.path : null);
  // Keep the 50 most recently viewed worktrees.
  savePreference('views', Object.fromEntries([...Object.entries(others).slice(-49), [w.id, path ? { mode: state.mode, path } : { mode: state.mode }]]));
  const view = [w !== state.workspaces[0] && `ws=${encodeURIComponent(w.name)}`, markdown && `md=${encodeURIComponent(state.path ?? '').replaceAll('%2F', '/')}`].filter(Boolean);
  const search = `?${[dirPart, ...view].join('&')}`;
  if (search !== location.search) history.replaceState(history.state, '', `${search}${location.hash}`);
  $('context-link').search = search;
  const named = view.filter(part => part.startsWith('ws='));
  $('code-link').search = `?${[dirPart, ...named, 'view=code'].join('&')}`;
  $('markdown-link').search = `?${[dirPart, ...named, `md=${encodeURIComponent(path ?? '').replaceAll('%2F', '/')}`].join('&')}`;
}
function setWorkspace(w, view = savedViews()[w.id]) {
  state.workspace = w;
  state.docs = []; state.file = null;
  state.mode = !w.git || view?.mode === 'markdown' ? 'markdown' : 'code';
  state.path = typeof view?.path === 'string' ? view.path : null;
  renderToolbar();
  void load({documents:true});
}
// Code and Markdown are pages of the dashboard that switch in place; modified clicks still open a new tab.
for (const [id, mode] of [['code-link', 'code'], ['markdown-link', 'markdown']]) $(id).addEventListener('click', e => {
  if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if (state.pending || state.mode === mode || !state.workspace) return;
  state.mode = mode;
  renderToolbar();
  void load({documents:true});
});
document.addEventListener('change', e => {
  if (e.target.id === 'wrap-lines') {
    savePreference('wrapLines', e.target.checked);
    e.target.closest('.card').toggleAttribute('data-no-wrap', !wrapLines());
    return;
  }
  if (e.target.id === 'text-size') {
    savePreference('textSize', choice(textSizes, e.target.value));
    e.target.closest('.card').dataset.textSize = textSize();
    return;
  }
  if (state.pending) return;
  if (e.target.id === 'theme' || e.target.id === 'markdownTheme') {
    savePreference(e.target.id, e.target.value);
    applyAppearance();
  } else if (e.target.id === 'worktree') {
    setWorkspace(state.workspaces.find(w => w.id === e.target.value));
    $('worktree').focus();
  } else if (e.target.id === 'source') {
    state.source = e.target.value;
    renderToolbar();
    void load();
    ($('ref') ?? $('source')).focus();
  }
});
document.addEventListener('click', async e => {
  const btn = e.target.closest('[data-act]');
  if (!btn || state.pending) return;
  const {act,value} = btn.dataset;
  if (act === 'close') { $('dialog').close(); return; }
  if (act === 'appearance') { openAppearance(); return; }
  if (act === 'toggle-files') { savePreference('filesHidden', !preferences.filesHidden); syncFilePanel(); return; }
  if (act === 'toggle-rail') { savePreference('railHidden', !preferences.railHidden); syncRailPanel(); return; }
  if (act === 'find-file') { openFinder(); return; }
  if (act === 'file-view') { savePreference('fileView', value); renderSidebar(); return; }
  if (act === 'folder') {
    e.preventDefault();
    const details = btn.parentElement;
    details.open = !details.open;
    folderStates.set(folderKey(value), details.open);
    const items = details.querySelector(':scope > .folder-items');
    if (details.open && items.hasAttribute('data-lazy')) fillFolder(value, Number(btn.dataset.depth), items);
    return;
  }
  if (act === 'rescan') {
    try {
      state.workspaces = await api('rescan', {});
      setWorkspace(state.workspaces.find(w => w.id === state.workspace?.id) ?? state.workspaces[0]);
    } catch (error) { toast(error.message); }
    return;
  }
  if (act === 'refresh') { void load({refresh:true}); return; }
  if (act === 'messages') { modal('Conversation in Pi', '<div id="conversation"></div>'); paintMessages(); return; }
  if (act === 'file') {
    openFile(value);
    $('files')?.querySelector('[aria-current=true]')?.focus({preventScroll:true});
    return;
  }
  if (!data()) return;
  if (act === 'diff-mode' || act === 'doc-mode') { state[act === 'diff-mode' ? 'diffMode' : 'docMode'] = value; resetSelection(); renderMain(); $('main').querySelector(`[data-act="${act}"][aria-pressed=true]`)?.focus(); return; }
  if (act === 'viewed') { const paths = viewed(); paths.has(state.file) ? paths.delete(state.file) : paths.add(state.file); state.visited.set(state.current.key, paths); resetSelection(); render(); $('main').querySelector('[data-act=viewed]')?.focus(); return; }
  if (act === 'line') { selectLines(btn,e.shiftKey,e.detail === 0); return; }
  if (act === 'selection-comment' || act === 'selection-ask') { if (state.selection) composer(state.selection.anchor,act.endsWith('ask') ? 'ask' : 'draft'); return; }
  if (act === 'block') { composer(mdAnchor(Number(value))); return; }
  if (act === 'file-comment' || act === 'ask') { composer(fileAnchor(),act === 'ask' ? 'ask' : 'draft'); return; }
  if (act === 'submit') { submitReview(); return; }
  if (act === 'cancel-reattach') { state.reattach = null; resetSelection(); renderMain(); return; }
  const draft = drafts().find(d => d.id === value);
  if (!draft) return;
  if (act === 'edit') composer(draft.anchor, 'draft', draft);
  if (act === 'delete') await writeAction(() => persist(drafts().filter(d => d !== draft)));
  if (act === 'reattach') { state.reattach = draft; resetSelection(); if (data().mode === 'markdown') state.docMode = 'rendered'; renderMain(); $('main').querySelector('.snap-alert.row')?.scrollIntoView({block:'nearest'}); }
  if (act === 'jump' && hasPath(draft.anchor.path)) {
    if (codeMode() && state.file !== draft.anchor.path) openFile(draft.anchor.path);
    const thread = $(`thread-${draft.id}`); thread?.focus({preventScroll:true}); thread?.scrollIntoView({block:'center'});
  }
});
async function poll() {
  try {
    const messages = await api('messages');
    if (JSON.stringify(messages) !== JSON.stringify(state.messages)) {
      const finished = messages.some(m => (m.state === 'answered' || m.state === 'failed') && state.messages.find(o => o.id === m.id)?.state !== m.state);
      state.messages = messages;
      if (finished) void sync();
      renderRail(); paintMessages();
    }
    connected(pendingMessage() ? `Pi session · ${pendingMessage().state}` : 'Pi session connected', true);
  } catch { connected('Pi session disconnected', false); }
  setTimeout(poll, pendingMessage() ? 1000 : 3000);
}
// The worktree list and appearance defaults from this tab's last visit, so a reload or a return from
// Context starts loading the view without waiting for them; the fresh copies replace them when they arrive.
const bootKey = 'pi-dashboard.boot';
function rememberedBoot() {
  try { const value = JSON.parse(sessionStorage.getItem(bootKey) ?? 'null'); return Array.isArray(value?.workspaces) && value.workspaces.length ? value : undefined; } catch { return undefined; }
}
function openLinkedView() {
  // A view in the URL wins over the remembered one for its worktree.
  const named = linkedView.get('ws'), linked = named === null ? state.workspaces[0] : state.workspaces.find(w => w.name === named);
  const fromUrl = linked && (linkedView.has('md') ? { mode: 'markdown', path: linkedView.get('md') || null } : named !== null || linkedView.get('view') === 'code' ? { mode: 'code' } : undefined);
  if (linked && fromUrl) setWorkspace(linked, fromUrl); else setWorkspace(state.workspaces[0]);
}
let started = false;
async function start() {
  const remembered = started ? undefined : rememberedBoot();
  started = true;
  if (remembered) {
    state.workspaces = remembered.workspaces; appearanceDefaults = remembered.appearance ?? {};
    applyAppearance();
    openLinkedView();
  }
  try {
    const [workspaces, defaults] = await Promise.all([api('workspaces'), api('appearance')]);
    try { sessionStorage.setItem(bootKey, JSON.stringify({ workspaces, appearance: defaults })); } catch {}
    appearanceDefaults = defaults;
    applyAppearance();
    const current = remembered && workspaces.find(w => w.id === state.workspace?.id);
    state.workspaces = workspaces;
    if (current) { state.workspace = current; renderToolbar(); } else openLinkedView();
    void poll();
  } catch (error) {
    connected('Not connected', false);
    $('main').innerHTML = `<div class="card empty-state" role="alert">${esc(error.message)}</div>`;
    setTimeout(start, 3000);
  }
}
void start();
