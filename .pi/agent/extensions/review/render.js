import { fileInfo, fileTree } from "./navigation.js";
import { $, button, esc, icon, opt, tabs, tag, where } from "./dom.js";

// Draws the toolbar, file panel, diff or document, and the review rail from the page's current state.
export function createRenderer(view) {
  const state = view.state;
  const folderStates = new Map();
  const folderKey = path => JSON.stringify([state.workspace?.id, state.mode, path]);
  let fillFolder = () => {};
  let lastTree = { paths: null, tree: null };
  const treeFor = paths => (lastTree.paths === paths ? lastTree.tree : (lastTree = { paths, tree: fileTree(paths) }).tree);
  const changedPaths = new WeakMap();
  const filePaths = () => {
    const snap = view.data();
    if (!view.codeMode()) return state.docs;
    if (!snap?.files) return [];
    if (!changedPaths.has(snap))
      changedPaths.set(
        snap,
        snap.files.map(f => f.path),
      );
    return changedPaths.get(snap);
  };
  const currentPath = () => (view.codeMode() ? state.file : state.path);
  function pathLabel(path, withDir) {
    const { dir, name } = fileInfo(path);
    return `<span class="file-label"><span>${esc(name)}</span>${withDir && dir ? `<small>${esc(dir)}</small>` : ""}</span>`;
  }
  function renderToolbar() {
    const w = state.workspace;
    $("target").innerHTML =
      `<label class="control">${icon("branch")}<select id="worktree" aria-label="Worktree">${state.workspaces.map(ws => opt(ws.id, ws.name + (ws.branch ? ` / ${ws.branch}` : " · folder"), w?.id)).join("")}</select></label>
    ${button("rescan", "", "refresh", "icon-btn", 'aria-label="Rescan worktrees" title="Rescan worktrees"')}
    ${
      state.mode === "code"
        ? `<label class="control">${icon("layers")}<select id="source" aria-label="Change source">${[
            ["unstaged", "Unstaged changes"],
            ["commit", "Commit"],
            ["pr", "Pull request"],
          ]
            .map(([id, label]) => opt(id, label, state.source))
            .join("")}</select></label>`
        : ""
    }
    ${state.mode === "code" && state.source !== "unstaged" ? `<form id="ref-form" class="row"><input class="ref" aria-label="${state.source === "pr" ? "Pull request number" : "Commit ref"}" ${state.source === "pr" ? 'inputmode="numeric" pattern="[1-9][0-9]*" required' : ""} id="ref" maxlength="180" value="${esc(state.refs[state.source])}" placeholder="${state.source === "pr" ? "PR number" : "HEAD"}"><button class="btn" type="submit">Load</button></form>` : ""}`;
    $("code-link").hidden = !!w && !w.git;
    for (const [link, mode] of [
      [$("code-link"), "code"],
      [$("markdown-link"), "markdown"],
    ]) {
      if (state.mode === mode) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
  }
  function syncFilePanel() {
    const hidden = view.preferences.filesHidden === true;
    $("layout").toggleAttribute("data-files-hidden", hidden);
    $("files-panel").hidden = hidden;
    const toggle = $("navigation-controls").querySelector("[data-act=toggle-files]");
    toggle.setAttribute("aria-expanded", String(!hidden));
    toggle.title = hidden ? "Show file panel" : "Hide file panel";
    $("files-edge").hidden = !hidden;
  }
  // The draft count stays on the toggle so collapsing the panel doesn't hide pending drafts.
  function syncRailPanel() {
    const hidden = view.preferences.railHidden === true,
      count = view.drafts().length;
    $("layout").toggleAttribute("data-rail-hidden", hidden);
    $("rail-panel").hidden = hidden;
    const toggle = $("navigation-controls").querySelector("[data-act=toggle-rail]");
    toggle.setAttribute("aria-expanded", String(!hidden));
    toggle.title = hidden ? "Show review panel" : "Hide review panel";
    $("rail-edge").hidden = !hidden;
    toggle.innerHTML = `${icon("rail")}Review${count ? ` ${tag(String(count), "amber")}` : ""}`;
  }
  function renderSidebar() {
    const w = state.workspace,
      paths = filePaths(),
      current = currentPath();
    const scroll = $("files")?.scrollTop ?? 0;
    const focus = $("sidebar").contains(document.activeElement) ? document.activeElement.dataset : undefined;
    const counts = new Map();
    const seen = view.viewed();
    const list = view.preferences.fileView === "list";
    view.drafts().forEach(d => counts.set(d.anchor.path, (counts.get(d.anchor.path) ?? 0) + 1));
    const file = (path, withDir) =>
      `<button type="button" class="file-row" data-act="file" data-value="${esc(path)}" aria-current="${current === path}" title="${esc(path)}">${icon("doc")}${pathLabel(path, withDir)}${counts.has(path) ? `<span class="count" title="Draft comments">${counts.get(path)}</span>` : view.codeMode() && seen.has(path) ? `<span class="check" title="Viewed">${icon("check")}</span>` : ""}</button>`;
    // Collapsed folders render their contents when first opened, so large trees stay cheap to draw.
    const grouped = (node, depth) =>
      [...node.folders.values()]
        .map(folder => {
          const expanded = folderStates.get(folderKey(folder.path)) ?? (depth === 0 || current?.startsWith(folder.path));
          return `<details ${expanded ? "open" : ""}><summary data-act="folder" data-value="${esc(folder.path)}" data-depth="${depth}" title="${esc(folder.path)}">${icon("chevron")}${icon("folder")}<span>${esc(folder.name)}</span></summary><div class="folder-items" ${expanded ? "" : "data-lazy"}>${expanded ? grouped(folder, depth + 1) : ""}</div></details>`;
        })
        .join("") + node.files.map(({ path }) => file(path, false)).join("");
    const tree = list ? undefined : treeFor(paths);
    fillFolder = (path, depth, items) => {
      let node = tree;
      for (const part of path.split("/").slice(0, -1)) node = node?.folders.get(part);
      if (node) items.innerHTML = grouped(node, depth + 1);
      items.removeAttribute("data-lazy");
    };
    const rows = list ? paths.map(path => file(path, true)).join("") : grouped(tree, 0);
    $("sidebar").innerHTML =
      `<div class="file-panel-head"><div class="label-row">${button("toggle-files", "", "panel", "icon-btn", 'aria-label="Hide file panel" title="Hide file panel" aria-controls="files-panel" aria-expanded="true"')}<div class="label">${view.codeMode() ? "Changed files" : "Documents"} · ${paths.length}</div></div><div class="tabs" aria-label="File navigator view">${tabs(
        [
          ["tree", "Tree", null],
          ["list", "List", null],
        ],
        list ? "list" : "tree",
        "file-view",
      )}</div></div>
    <nav class="file-nav" id="files" aria-label="Files">${rows || '<span class="hint">No files to show</span>'}</nav>
    <div class="sidebar-note"><strong>${w?.git ? "Worktree" : "Folder"}</strong><br>${esc(w?.root)}${view.codeMode() && view.data() ? `<br>${seen.size} of ${paths.length} viewed` : ""}</div>`;
    $("files").scrollTop = scroll;
    if (focus?.act)
      [...$("sidebar").querySelectorAll("[data-act]")]
        .find(el => el.dataset.act === focus.act && el.dataset.value === focus.value)
        ?.focus({ preventScroll: true });
  }
  function renderRail() {
    const count = view.drafts().length,
      stale = view.drafts().filter(d => d.stale).length;
    const message = state.messages.at(-1);
    const busy = !!view.pendingMessage();
    syncRailPanel();
    $("rail").innerHTML =
      `<div class="rail-head"><h2>Review to Pi</h2>${tag(`${count} ${count === 1 ? "draft" : "drafts"}`, count ? "amber" : "")}${button("toggle-rail", "", "rail", "icon-btn", 'aria-label="Hide review panel" title="Hide review panel" aria-controls="rail-panel" aria-expanded="true"')}</div>
    <p class="hint">Drafts stay in this Pi session. Nothing is posted to GitHub.</p>
    ${stale ? `<div class="snap-alert">${stale} ${stale === 1 ? "draft needs" : "drafts need"} reattaching or removing before sending.</div>` : ""}
    <div class="thread-list">${
      view
        .drafts()
        .map(
          d => `<div class="thread-summary"><button type="button" class="thread-item" data-act="jump" data-value="${d.id}"><span class="thread-title"><strong>${esc(where(d.anchor))}</strong>${tag(d.stale ? "Stale" : "Draft", d.stale ? "stale" : "amber")}</span><span class="thread-body">${esc(d.body)}</span></button>
      ${d.stale && !view.hasPath(d.anchor.path) ? button("delete", "Remove draft", null, "ghost", `data-value="${d.id}"`) : ""}</div>`,
        )
        .join("") || '<p class="hint">Add a comment on a line, a passage, or a whole file.</p>'
    }</div>
    <div class="actions">${button("submit", "Submit review", "arrow", "btn primary", !view.data() || busy || stale || state.pending ? "disabled" : "")}${button("ask", "Ask Pi", "comment", "btn", !view.selectedPath() || busy || state.pending ? "disabled" : "")}<p class="hint">${busy ? "Pi is working on your last message." : "Sends to the Pi session that opened this review."}</p></div>
    ${message ? `<div class="preview-msg" aria-live="polite"><span class="label">${esc(message.kind === "ask" ? "Question" : "Review")} · ${esc(message.state)}</span><p>${esc(message.title)}</p>${button("messages", "View conversation", null, "ghost")}</div>` : ""}`;
  }
  function inline(list) {
    return list
      .map(
        d => `<div class="inline-thread"><div class="comment-card" id="thread-${d.id}" tabindex="-1">
    <div class="person"><span class="avatar">Y</span><strong>You</strong>${tag(d.stale ? "Stale" : "Draft", d.stale ? "stale" : "amber")}</div>
    ${d.stale && d.quote ? `<blockquote>${esc(d.quote)}</blockquote>` : ""}<p>${esc(d.body)}</p>
    <div class="comment-foot"><span>${esc(where(d.anchor))}</span><div class="row">${d.stale ? button("reattach", "Reattach", null, "ghost", `data-value="${d.id}"`) : ""}${button("edit", "Edit", null, "ghost", `data-value="${d.id}"`)}${button("delete", "Remove", null, "ghost", `data-value="${d.id}"`)}</div></div>
    </div></div>`,
      )
      .join("");
  }
  function gutter(side, line) {
    return line === null
      ? "<span></span>"
      : button(
          "line",
          line,
          null,
          "ln",
          `data-side="${side}" data-value="${line}" aria-label="Select ${side} line ${line}" title="Select line · Shift-click for a range" aria-pressed="false"`,
        );
  }
  function align(rows) {
    const pairs = [];
    for (let i = 0; i < rows.length;) {
      if (rows[i].kind === "context") {
        pairs.push([rows[i], rows[i]]);
        i++;
        continue;
      }
      const before = [],
        after = [];
      while (i < rows.length && rows[i].kind !== "context") {
        const row = rows[i++];
        (row.kind === "del" ? before : after).push(row);
      }
      for (let j = 0; j < Math.max(before.length, after.length); j++) pairs.push([before[j], after[j]]);
    }
    return pairs;
  }
  function renderDiff(file, comments) {
    const anchored = comments.filter(d => !d.stale && d.anchor.kind === "diff");
    const highlighted = (row, side) =>
      anchored.some(({ anchor: a }) => a.side === side && row[side] !== null && row[side] >= a.start && row[side] <= a.end);
    const end = (row, side) => (row ? anchored.filter(({ anchor: a }) => a.side === side && row[side] === a.end) : []);
    const body = r =>
      `<span class="sign">${r.kind === "add" ? "+" : r.kind === "del" ? "−" : ""}</span><code class="source">${r.html ?? esc(r.text)}</code>`;
    const half = (r, side) =>
      r
        ? `<div class="half ${r.kind} ${highlighted(r, side) ? "active" : ""}">${gutter(side, r[side])}${body(r)}</div>`
        : '<div class="half"></div>';
    return `<div class="diff"><div class="diff-content">${file.notice ? `<p class="empty-file hint">${esc(file.notice)}</p>` : ""}${file.hunks
      .map(
        h =>
          `<div class="hunk">${esc(h.header)}</div>` +
          (view.diffMode() === "split"
            ? align(h.rows)
                .map(
                  ([a, b]) =>
                    `<div class="split-row">${half(a, "old")}${half(b, "new")}</div>${inline([...end(a, "old"), ...end(b, "new")])}`,
                )
                .join("")
            : h.rows
                .map(
                  r =>
                    `<div class="diff-row ${r.kind} ${highlighted(r, "old") || highlighted(r, "new") ? "active" : ""}">${gutter("old", r.old)}${gutter("new", r.new)}${body(r)}</div>${inline([...end(r, "old"), ...end(r, "new")])}`,
                )
                .join("")),
      )
      .join("")}</div></div>`;
  }
  function renderDocument(doc, comments) {
    const anchors = comments.filter(d => !d.stale && d.anchor.kind === "markdown");
    if (state.docMode === "source")
      return `<div class="markdown-preview" id="markdown-preview" data-theme="${view.mdTheme()}"><pre class="source-doc">${esc(doc.source)}</pre>${inline(anchors)}</div>`;
    return `<div class="markdown-preview" id="markdown-preview" data-theme="${view.mdTheme()}"><article class="document">${
      doc.blocks
        .map((block, i) => {
          const here = anchors.filter(d => d.anchor.start === block.start && d.anchor.end === block.end);
          return `<div class="doc-block ${here.length ? "annotated" : ""}" data-block="${i}">${button("block", "", "plus", "icon-btn block-add", `data-value="${i}" aria-label="Comment on block at line ${block.start}" title="Comment on block"`)}<div class="block-content">${block.html}</div></div>${inline(here)}`;
        })
        .join("") || '<p class="hint">No rendered Markdown in this file.</p>'
    }</article></div>`;
  }
  function markPassages() {
    if (state.mode !== "markdown" || state.docMode !== "rendered") return;
    const byBlock = new Map();
    for (const d of view.drafts()) {
      if (d.stale || d.anchor.kind !== "markdown" || !d.anchor.selection) continue;
      const i = view.data().blocks.findIndex(b => b.start === d.anchor.start && b.end === d.anchor.end);
      if (!byBlock.has(i)) byBlock.set(i, []);
      byBlock.get(i).push(d.anchor.selection);
    }
    for (const [i, quotes] of byBlock) {
      const parent = document.querySelector(`[data-block="${i}"] .block-content`);
      if (!parent) continue;
      for (const quote of quotes) {
        const walk = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
        const nodes = [];
        let node,
          text = "";
        while ((node = walk.nextNode())) {
          nodes.push([node, text.length]);
          text += node.data;
        }
        const start = text.indexOf(quote);
        if (start < 0) continue;
        // Mark overlapping text nodes independently to preserve emphasis, links, and block structure.
        for (const [node, pos] of nodes) {
          const a = Math.max(0, start - pos),
            b = Math.min(node.length, start + quote.length - pos);
          if (a >= b || node.parentElement.closest("mark")) continue;
          const range = document.createRange();
          range.setStart(node, a);
          range.setEnd(node, b);
          const mark = document.createElement("mark");
          mark.className = "doc-quote";
          range.surroundContents(mark);
        }
      }
    }
  }
  function renderMain() {
    const snap = view.data(),
      code = state.mode === "code",
      file = view.activeFile(),
      path = view.selectedPath(),
      w = state.workspace;
    const comments = view.drafts().filter(d => d.anchor.path === path);
    const rows = file?.hunks.flatMap(h => h.rows) ?? [];
    const pinned = code && state.source !== "unstaged";
    const title = snap?.title ?? (code ? "Review code changes" : "Review rendered Markdown");
    const reattachHint = state.reattach
      ? `<div class="snap-alert row">Select a new ${code ? "line or range" : "block or passage"} for the stale draft. ${button("cancel-reattach", "Cancel", null, "ghost")}</div>`
      : "";
    const empty = state.loading
      ? "Loading review…"
      : state.error ||
        (snap
          ? "This worktree has no changes for this target."
          : code
            ? "Enter a commit ref or pull request number, then select Load."
            : "No Markdown documents found.");
    $("main").innerHTML =
      `<div class="main-inner"><div class="crumb">${icon("folder")}<strong>${esc(w?.name)}</strong>${w?.branch ? ` / ${esc(w.branch)}` : ""}${tag(code ? "Code review" : "Markdown review")}</div>
    <div class="hero"><div><h1>${esc(title)}</h1><p>${esc(snap?.description)}</p>${snap ? `<div class="revisions"><code title="${esc(snap.revision)}">${esc(snap.revision.replace(/[\da-f]{40,64}/gi, x => x.slice(0, 8)))}</code></div>` : ""}</div>
    <div class="controls">${pinned && snap ? tag("Pinned snapshot") : ""}${button("refresh", "Refresh", "refresh", "btn", state.loading || state.pending ? "disabled" : "")}</div></div>
    ${snap?.warning ? `<div class="snap-alert">${esc(snap.warning)}</div>` : ""}${reattachHint}
    ${
      snap && path
        ? `<section class="card" aria-label="${esc(path)}" data-text-size="${view.textSize()}" ${view.wrapLines() ? "" : "data-no-wrap"}><div class="card-bar"><div class="file-meta">${icon("doc")}<strong>${esc(file?.oldPath ? file.oldPath + " → " + path : path)}</strong>${code ? `<span class="plus">+${rows.filter(r => r.kind === "add").length}</span><span class="minus">−${rows.filter(r => r.kind === "del").length}</span>` : ""}</div>
      <div class="controls">${code ? button("viewed", view.viewed().has(path) ? "Viewed" : "Mark viewed", "check", "ghost", `aria-pressed="${view.viewed().has(path)}"`) : ""}<div class="tabs" aria-label="File view">${
        code
          ? tabs(
              [
                ["unified", "Unified"],
                ["split", "Split"],
              ],
              view.diffMode(),
              "diff-mode",
            )
          : tabs(
              [
                ["rendered", "Rendered"],
                ["source", "Source"],
              ],
              state.docMode,
              "doc-mode",
            )
      }</div><label class="control wrap-control"><input type="checkbox" id="wrap-lines" ${view.wrapLines() ? "checked" : ""}> Wrap lines</label><label class="control text-size-control">Text size <select id="text-size">${Object.entries(
        view.textSizes,
      )
        .map(([size, label]) => opt(size, label, view.textSize()))
        .join("")}</select></label></div></div>
      <div class="note-bar"><span>${code ? "Select a line number · <kbd>Shift</kbd> + click extends the range" : state.docMode === "rendered" ? "Select text to comment · Or use + beside a block" : "Source preview · Switch to Rendered to annotate passages"}</span>${button("file-comment", "File comment", "comment", "ghost")}</div>
      ${code ? renderDiff(file, comments) : renderDocument(snap, comments)}${inline(comments.filter(d => d.stale || d.anchor.kind === "file"))}</section>`
        : `<div class="card empty-state" role="status">${esc(empty)}</div>`
    }
    <footer>Local to this Pi session · Read-only review browser</footer></div>`;
    if (snap) markPassages();
  }
  function render() {
    renderSidebar();
    renderMain();
    renderRail();
  }
  return {
    render,
    renderToolbar,
    renderSidebar,
    renderMain,
    renderRail,
    syncFilePanel,
    syncRailPanel,
    filePaths,
    currentPath,
    pathLabel,
    fileInfo,
    folderStates,
    folderKey,
    fillFolder: (path, depth, items) => fillFolder(path, depth, items),
  };
}
