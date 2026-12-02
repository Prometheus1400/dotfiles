import { applyUiTheme, choice, defaultUiTheme, osTheme, preferenceKey, readPreferences, uiThemes, writePreference } from "./appearance.js";
import { createSessionFetch, pendingPollMs, pollMs, requestTimeoutMs } from "./session.js";
import { $, button, esc, icon } from "./dom.js";
import { createRenderer } from "./render.js";
import { createAnnotator } from "./annotate.js";
import { createSnapshot } from "./snapshot.js";

const capability = location.hash.slice(1);
const sessionFetch = createSessionFetch(capability, {
  epoch: document.querySelector("meta[name=pi-session]")?.content,
  timeoutMs: () => pacing().requestTimeoutMs,
});
$("context-link").hash = capability;
$("context-link").search = location.search;
$("code-link").hash = $("markdown-link").hash = capability;
// The query is `?<launch folder>[&ws=<worktree>][&md=<doc>]`, so a reload or a shared link reopens the same view.
const [dirPart = "", ...viewParts] = location.search.slice(1).split("&");
const dir = decodeURIComponent(dirPart);
const linkedView = new URLSearchParams(viewParts.join("&"));
if (dir) document.title = `${dir} · ${document.title}`;
const state = {
  workspaces: [],
  workspace: null,
  mode: "code",
  source: "unstaged",
  refs: { commit: "HEAD", pr: "" },
  docs: [],
  path: null,
  current: null,
  file: null,
  visited: new Map(),
  diffMode: "",
  docMode: "rendered",
  messages: [],
  pending: false,
  loading: false,
  error: "",
  selection: null,
  reattach: null,
};
const markdownThemes = {
  inherit: "Match UI",
  cursor: "Cursor Light Modern",
  paper: "Paper",
  graphite: "Midnight",
  mocha: "Catppuccin Mocha",
};
const defaultThemes = { theme: defaultUiTheme, markdownTheme: "cursor" };
const textSizes = { small: "Small", normal: "Default", large: "Large", "extra-large": "Extra large" };
const preferences = { ...readPreferences() };
let appearanceDefaults = {};
let toastTimer;
function savePreference(key, value) {
  if (value === "") delete preferences[key];
  else preferences[key] = value;
  writePreference(key, value);
}
const configured = (key, fallback) => (appearanceDefaults[key] === undefined ? fallback : appearanceDefaults[key]);
const configuredTheme = (key, choices) => choice(choices, appearanceDefaults[key]) || defaultThemes[key];
const uiTheme = () => choice(uiThemes, preferences.theme) || configuredTheme("theme", uiThemes);
const mdTheme = () => choice(markdownThemes, preferences.markdownTheme) || configuredTheme("markdownTheme", markdownThemes);
const wrapLines = () => (preferences.wrapLines === undefined ? configured("wrapLines", true) !== false : preferences.wrapLines !== false);
const textSize = () => choice(textSizes, preferences.textSize) || choice(textSizes, configured("textSize", "normal")) || "normal";
const diffMode = () =>
  choice({ unified: "Unified", split: "Split" }, preferences.diffMode) ||
  choice({ unified: "Unified", split: "Split" }, configured("diffMode", "unified")) ||
  "unified";
const pacing = () => ({
  pollMs: Number(configured("pollMs", pollMs)) || pollMs,
  requestTimeoutMs: Number(configured("requestTimeoutMs", requestTimeoutMs)) || requestTimeoutMs,
});
function applyAppearance() {
  applyUiTheme(uiTheme());
  const preview = $("markdown-preview");
  if (preview) preview.dataset.theme = mdTheme();
}
osTheme.addEventListener("change", applyAppearance);
window.addEventListener("storage", event => {
  if (event.key !== preferenceKey && event.key !== null) return;
  const theme = choice(uiThemes, readPreferences().theme);
  if (theme === choice(uiThemes, preferences.theme)) return;
  preferences.theme = theme;
  applyAppearance();
  if ($("theme")) $("theme").value = theme;
});
applyAppearance();
const data = () => state.current?.data;
const drafts = () => state.current?.drafts ?? [];
const activeFile = () => data()?.files?.find(f => f.path === state.file);
const viewed = () => state.visited.get(state.current?.key) ?? new Set();
const selectedPath = () => (data()?.mode === "markdown" ? data().path : activeFile()?.path);
const pendingMessage = () => state.messages.find(m => m.state === "queued" || m.state === "running");
const codeMode = () => state.mode === "code";
function connected(text, live) {
  $("connection").textContent = text;
  $("signal").dataset.connected = String(live);
}
// Requests that only read can be retried safely when a connection stalls.
const readOnly = new Set(["documents", "snapshot", "rescan"]);
async function api(path, body, signal) {
  let response;
  try {
    response = await sessionFetch(path, {
      method: body === undefined ? "GET" : "POST",
      retry: body === undefined || readOnly.has(path),
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (signal?.aborted || !(error instanceof TypeError)) throw error;
    throw new Error("The Pi dashboard is unavailable. Run /review in Pi and reopen its URL.");
  }
  const value = await response.json();
  if (!response.ok) throw new Error(value.error || "The review request failed.");
  return value;
}
function toast(text) {
  clearTimeout(toastTimer);
  $("toast").textContent = text;
  toastTimer = setTimeout(() => {
    $("toast").textContent = "";
  }, 5200);
}
function resetSelection() {
  state.selection = null;
  $("selection").replaceChildren();
  document.querySelectorAll(".preview").forEach(el => el.classList.remove("preview"));
  document.querySelectorAll(".ln[aria-pressed=true]").forEach(el => el.setAttribute("aria-pressed", "false"));
}
function hasPath(path) {
  return data()?.mode === "markdown" ? data().path === path : !!data()?.files?.some(f => f.path === path);
}
// Each worktree reopens in the mode (and document) it was last viewed in.
const savedViews = () => (preferences.views && typeof preferences.views === "object" ? preferences.views : {});
function syncView() {
  const w = state.workspace;
  if (!w) return;
  const markdown = state.mode === "markdown";
  const { [w.id]: previous, ...others } = savedViews();
  const path = (markdown ? state.path : null) ?? (typeof previous?.path === "string" ? previous.path : null);
  // Keep the 50 most recently viewed worktrees.
  savePreference(
    "views",
    Object.fromEntries([...Object.entries(others).slice(-49), [w.id, path ? { mode: state.mode, path } : { mode: state.mode }]]),
  );
  const view = [
    w !== state.workspaces[0] && `ws=${encodeURIComponent(w.name)}`,
    markdown && `md=${encodeURIComponent(state.path ?? "").replaceAll("%2F", "/")}`,
  ].filter(Boolean);
  const search = `?${[dirPart, ...view].join("&")}`;
  if (search !== location.search) history.replaceState(history.state, "", `${search}${location.hash}`);
  $("context-link").search = search;
  const named = view.filter(part => part.startsWith("ws="));
  $("code-link").search = `?${[dirPart, ...named, "view=code"].join("&")}`;
  $("markdown-link").search = `?${[dirPart, ...named, `md=${encodeURIComponent(path ?? "").replaceAll("%2F", "/")}`].join("&")}`;
}

const view = {
  state,
  preferences,
  markdownThemes,
  textSizes,
  api,
  toast,
  data,
  drafts,
  activeFile,
  viewed,
  selectedPath,
  pendingMessage,
  codeMode,
  hasPath,
  resetSelection,
  syncView,
  savePreference,
  configuredTheme,
  mdTheme,
  wrapLines,
  textSize,
  diffMode,
};
const page = createRenderer(view);
const notes = createAnnotator(view);
const snap = createSnapshot(view);
Object.assign(view, {
  render: page.render,
  renderToolbar: page.renderToolbar,
  renderSidebar: page.renderSidebar,
  renderMain: page.renderMain,
  renderRail: page.renderRail,
  filePaths: page.filePaths,
  currentPath: page.currentPath,
  pathLabel: page.pathLabel,
  fileInfo: page.fileInfo,
  folderStates: page.folderStates,
  folderKey: page.folderKey,
  reconcile: notes.reconcile,
  openFile: snap.openFile,
});

$("navigation-controls").innerHTML =
  `${button("toggle-files", "Files", "panel", "btn", 'aria-controls="files-panel"')}${button("find-file", "Find file", "search", "btn", 'title="Find file (Ctrl/⌘+K or /)" aria-keyshortcuts="Control+K Meta+K /"')}${button("toggle-rail", "Review", "rail", "btn", 'aria-controls="rail-panel"')}`;
$("appearance-control").innerHTML = button("appearance", "", "sun", "icon-btn", 'aria-label="Appearance" title="Appearance"');
$("files-edge").innerHTML = icon("panel");
$("rail-edge").innerHTML = icon("rail");
page.syncFilePanel();
page.syncRailPanel();

function setWorkspace(w, remembered = savedViews()[w.id]) {
  state.workspace = w;
  state.docs = [];
  state.file = null;
  state.mode = !w.git || remembered?.mode === "markdown" ? "markdown" : "code";
  state.path = typeof remembered?.path === "string" ? remembered.path : null;
  page.renderToolbar();
  void snap.load({ documents: true });
}
// Code and Markdown are pages of the dashboard that switch in place; modified clicks still open a new tab.
for (const [id, mode] of [
  ["code-link", "code"],
  ["markdown-link", "markdown"],
])
  $(id).addEventListener("click", e => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    if (state.pending || state.mode === mode || !state.workspace) return;
    state.mode = mode;
    page.renderToolbar();
    void snap.load({ documents: true });
  });
document.addEventListener("change", e => {
  if (e.target.id === "wrap-lines") {
    savePreference("wrapLines", e.target.checked);
    e.target.closest(".card").toggleAttribute("data-no-wrap", !wrapLines());
    return;
  }
  if (e.target.id === "text-size") {
    savePreference("textSize", choice(textSizes, e.target.value));
    e.target.closest(".card").dataset.textSize = textSize();
    return;
  }
  if (state.pending) return;
  if (e.target.id === "theme" || e.target.id === "markdownTheme") {
    savePreference(e.target.id, e.target.value);
    applyAppearance();
  } else if (e.target.id === "worktree") {
    setWorkspace(state.workspaces.find(w => w.id === e.target.value));
    $("worktree").focus();
  } else if (e.target.id === "source") {
    state.source = e.target.value;
    page.renderToolbar();
    void snap.load();
    ($("ref") ?? $("source")).focus();
  }
});
document.addEventListener("click", async e => {
  const btn = e.target.closest("[data-act]");
  if (!btn || state.pending) return;
  const { act, value } = btn.dataset;
  if (act === "close") {
    $("dialog").close();
    return;
  }
  if (act === "appearance") {
    notes.openAppearance();
    return;
  }
  if (act === "toggle-files") {
    savePreference("filesHidden", !preferences.filesHidden);
    page.syncFilePanel();
    return;
  }
  if (act === "toggle-rail") {
    savePreference("railHidden", !preferences.railHidden);
    page.syncRailPanel();
    return;
  }
  if (act === "find-file") {
    notes.openFinder();
    return;
  }
  if (act === "file-view") {
    savePreference("fileView", value);
    page.renderSidebar();
    return;
  }
  if (act === "folder") {
    e.preventDefault();
    const details = btn.parentElement;
    details.open = !details.open;
    page.folderStates.set(page.folderKey(value), details.open);
    const items = details.querySelector(":scope > .folder-items");
    if (details.open && items.hasAttribute("data-lazy")) page.fillFolder(value, Number(btn.dataset.depth), items);
    return;
  }
  if (act === "rescan") {
    try {
      state.workspaces = await api("rescan", {});
      setWorkspace(state.workspaces.find(w => w.id === state.workspace?.id) ?? state.workspaces[0]);
    } catch (error) {
      toast(error.message);
    }
    return;
  }
  if (act === "refresh") {
    void snap.load({ refresh: true });
    return;
  }
  if (act === "messages") {
    notes.showModal("Conversation in Pi", '<div id="conversation"></div>');
    notes.paintMessages();
    return;
  }
  if (act === "file") {
    snap.openFile(value);
    $("files")?.querySelector("[aria-current=true]")?.focus({ preventScroll: true });
    return;
  }
  if (!data()) return;
  if (act === "diff-mode" || act === "doc-mode") {
    if (act === "diff-mode") savePreference("diffMode", value);
    else state.docMode = value;
    resetSelection();
    page.renderMain();
    $("main").querySelector(`[data-act="${act}"][aria-pressed=true]`)?.focus();
    return;
  }
  if (act === "viewed") {
    const paths = viewed();
    paths.has(state.file) ? paths.delete(state.file) : paths.add(state.file);
    state.visited.set(state.current.key, paths);
    resetSelection();
    page.render();
    $("main").querySelector("[data-act=viewed]")?.focus();
    return;
  }
  if (act === "line") {
    notes.selectLines(btn, e.shiftKey, e.detail === 0);
    return;
  }
  if (act === "selection-comment" || act === "selection-ask") {
    if (state.selection) notes.composer(state.selection.anchor, act.endsWith("ask") ? "ask" : "draft");
    return;
  }
  if (act === "block") {
    notes.composer({
      kind: "markdown",
      path: data().path,
      start: data().blocks[Number(value)].start,
      end: data().blocks[Number(value)].end,
      selection: "",
    });
    return;
  }
  if (act === "file-comment" || act === "ask") {
    notes.composer({ kind: "file", path: selectedPath() }, act === "ask" ? "ask" : "draft");
    return;
  }
  if (act === "submit") {
    notes.submitReview();
    return;
  }
  if (act === "cancel-reattach") {
    state.reattach = null;
    resetSelection();
    page.renderMain();
    return;
  }
  const draft = drafts().find(d => d.id === value);
  if (!draft) return;
  if (act === "edit") notes.composer(draft.anchor, "draft", draft);
  if (act === "delete") await notes.writeAction(() => notes.persist(drafts().filter(d => d !== draft)));
  if (act === "reattach") {
    state.reattach = draft;
    resetSelection();
    if (data().mode === "markdown") state.docMode = "rendered";
    page.renderMain();
    $("main").querySelector(".snap-alert.row")?.scrollIntoView({ block: "nearest" });
  }
  if (act === "jump" && hasPath(draft.anchor.path)) {
    if (codeMode() && state.file !== draft.anchor.path) snap.openFile(draft.anchor.path);
    const thread = $(`thread-${draft.id}`);
    thread?.focus({ preventScroll: true });
    thread?.scrollIntoView({ block: "center" });
  }
});
async function poll() {
  try {
    const messages = await api("messages");
    if (JSON.stringify(messages) !== JSON.stringify(state.messages)) {
      const finished = messages.some(
        m => (m.state === "answered" || m.state === "failed") && state.messages.find(o => o.id === m.id)?.state !== m.state,
      );
      state.messages = messages;
      if (finished) void snap.sync();
      page.renderRail();
      notes.paintMessages();
    }
    connected(pendingMessage() ? `Pi session · ${pendingMessage().state}` : "Pi session connected", true);
  } catch {
    connected("Pi session disconnected", false);
  }
  setTimeout(poll, pendingMessage() ? Math.min(pendingPollMs, pacing().pollMs) : pacing().pollMs);
}
// The worktree list and appearance defaults from this tab's last visit, so a reload or a return from
// Context starts loading the view without waiting for them; the fresh copies replace them when they arrive.
const bootKey = "pi-dashboard.boot";
function rememberedBoot() {
  try {
    const value = JSON.parse(sessionStorage.getItem(bootKey) ?? "null");
    return Array.isArray(value?.workspaces) && value.workspaces.length ? value : undefined;
  } catch {
    return undefined;
  }
}
function openLinkedView() {
  // A view in the URL wins over the remembered one for its worktree.
  const named = linkedView.get("ws"),
    linked = named === null ? state.workspaces[0] : state.workspaces.find(w => w.name === named);
  const fromUrl =
    linked &&
    (linkedView.has("md")
      ? { mode: "markdown", path: linkedView.get("md") || null }
      : named !== null || linkedView.get("view") === "code"
        ? { mode: "code" }
        : undefined);
  if (linked && fromUrl) setWorkspace(linked, fromUrl);
  else setWorkspace(state.workspaces[0]);
}
let started = false;
async function start() {
  const remembered = started ? undefined : rememberedBoot();
  started = true;
  if (remembered) {
    state.workspaces = remembered.workspaces;
    appearanceDefaults = remembered.appearance ?? {};
    applyAppearance();
    openLinkedView();
  }
  try {
    const [workspaces, defaults] = await Promise.all([api("workspaces"), api("appearance")]);
    try {
      sessionStorage.setItem(bootKey, JSON.stringify({ workspaces, appearance: defaults }));
    } catch {}
    appearanceDefaults = defaults;
    applyAppearance();
    const current = remembered && workspaces.find(w => w.id === state.workspace?.id);
    state.workspaces = workspaces;
    if (current) {
      state.workspace = current;
      page.renderToolbar();
    } else openLinkedView();
    void poll();
  } catch (error) {
    connected("Not connected", false);
    $("main").innerHTML = `<div class="card empty-state" role="alert">${esc(error.message)}</div>`;
    setTimeout(start, 3000);
  }
}
const watch = () => {
  const wait = pacing().pollMs;
  setTimeout(() => {
    if (snap.followsWorktree()) void snap.sync();
    watch();
  }, wait);
};
watch();
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) void snap.sync();
});
void start();
