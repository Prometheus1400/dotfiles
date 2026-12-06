import { $ } from "./dom.js";

// The review page's snapshot, worktree, and background-sync state. Rendering and annotation read it through `view`.
export function createSnapshot(view) {
  const state = view.state;
  let controller;
  const prefetched = new Map();
  const prefetchKey = (w, target) => (target.mode === "markdown" ? `${w.id}\0${target.path}` : undefined);
  function prefetch(path) {
    const w = state.workspace,
      target = { mode: "markdown", path };
    const key = prefetchKey(w, target);
    if (!w || view.codeMode() || path === state.path || prefetched.has(key)) return;
    const request = view.api("snapshot", { workspace: w.id, target, cached: true });
    request.catch(() => prefetched.delete(key));
    prefetched.set(key, request);
    if (prefetched.size > 6) prefetched.delete(prefetched.keys().next().value);
    setTimeout(() => {
      if (prefetched.get(key) === request) prefetched.delete(key);
    }, 15_000);
  }
  function takePrefetch(w, target) {
    const key = prefetchKey(w, target),
      request = key && prefetched.get(key);
    if (request) prefetched.delete(key);
    return request;
  }
  function currentTarget() {
    const target =
      state.mode === "code"
        ? { mode: "code", source: state.source, ref: state.refs[state.source] ?? "" }
        : { mode: "markdown", path: state.path };
    return (target.mode === "markdown" ? !target.path : target.source === "pr" && !target.ref) ? undefined : target;
  }
  function busy(on) {
    $("main").inert = on;
    if (on) $("main").setAttribute("aria-busy", "true");
    else $("main").removeAttribute("aria-busy");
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
    state.error = "";
    state.loading = true;
    state.reattach = null;
    view.resetSelection();
    if (kept) busy(true);
    else view.render();
    const w = state.workspace;
    if (!w) return;
    try {
      // A remembered document loads alongside the document list instead of after it.
      const fetchSnapshot = target =>
        (!refresh && takePrefetch(w, target)) || view.api("snapshot", { workspace: w.id, target, cached: !refresh }, signal);
      const early =
        state.mode === "markdown" && state.path && (documents || refresh)
          ? Object.assign(fetchSnapshot(currentTarget()), { path: state.path })
          : undefined;
      early?.catch(() => {});
      if (state.mode === "markdown" && (documents || refresh)) {
        state.docs = await view.api("documents", { workspace: w.id, fresh: !!refresh }, signal);
        if (signal.aborted) return;
        if (!state.docs.includes(state.path)) state.path = state.docs[0] ?? null;
      }
      view.syncView();
      const target = currentTarget();
      if (!target) return;
      const result = await (early && state.path === early.path ? early : fetchSnapshot(target));
      if (signal.aborted) return;
      state.current = result;
      const snap = result.data;
      if (snap.mode === "code" && !snap.files.some(f => f.path === state.file)) state.file = snap.files[0]?.path;
      result.drafts = result.drafts.map(view.reconcile);
      if (refresh) view.toast(previous === snap.id ? "Snapshot is up to date." : "Snapshot refreshed.");
      // A remembered snapshot shows at once; confirm it against the worktree right after.
      if (result.cached) queueMicrotask(() => void sync());
    } catch (error) {
      if (!signal.aborted) state.error = error.message;
    } finally {
      if (!signal.aborted) {
        state.loading = false;
        busy(false);
        view.render();
        $("finder")?.dispatchEvent(new Event("input"));
      }
    }
  }
  // Unstaged changes and Markdown follow the worktree; commits and PRs update when Pi finishes a message.
  const followsWorktree = () => state.mode === "markdown" || state.source === "unstaged";
  let syncing = false;
  const userBusy = () =>
    state.loading || state.pending || state.reattach || state.selection || $("dialog").open || !!getSelection()?.toString();
  async function sync() {
    const current = state.current,
      w = state.workspace,
      target = currentTarget();
    if (syncing || !current || !w || !target || document.hidden || userBusy()) return;
    syncing = true;
    try {
      const result = await view.api("snapshot", { workspace: w.id, target, known: current.data.id });
      if (state.current !== current || result.unchanged || result.data.id === current.data.id || userBusy()) return;
      const snap = result.data;
      if (snap.mode === "code" && !snap.files.some(f => f.path === state.file)) state.file = snap.files[0]?.path;
      const before = current.drafts.filter(d => d.stale).length;
      state.current = result;
      result.drafts = result.drafts.map(view.reconcile);
      const stale = state.current.drafts.filter(d => d.stale).length;
      view.render();
      if (stale > before) view.toast(`${stale} ${stale === 1 ? "draft needs" : "drafts need"} reattaching after the file changed.`);
    } catch {
      // A later tick or Refresh retries; the connection status reports outages.
    } finally {
      syncing = false;
    }
  }
  $("sidebar").addEventListener("pointerover", e => {
    const row = e.target.closest?.(".file-row[data-act=file]");
    if (row) prefetch(row.dataset.value);
  });
  document.addEventListener("submit", e => {
    if (e.target.id !== "ref-form") return;
    e.preventDefault();
    state.refs[state.source] = $("ref").value.trim();
    void load();
  });
  return {
    load,
    sync,
    followsWorktree,
    currentTarget,
    openFile(path) {
      view.resetSelection();
      state.reattach = null;
      const parts = view.fileInfo(path).dir.split("/").slice(0, -1);
      let folder = "";
      for (const part of parts) {
        folder += `${part}/`;
        view.folderStates.set(view.folderKey(folder), true);
      }
      if (view.codeMode()) {
        state.file = path;
        view.render();
      } else if (state.path !== path || !view.data()) {
        state.path = path;
        for (const row of $("sidebar").querySelectorAll(".file-row[aria-current]"))
          row.setAttribute("aria-current", String(row.dataset.value === path));
        void load({ keep: true });
      } else view.renderSidebar();
    },
  };
}
