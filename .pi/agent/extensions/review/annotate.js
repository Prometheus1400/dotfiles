import { findFiles } from "./navigation.js";
import { choice, uiThemes } from "./appearance.js";
import { $, button, esc, icon, opt, where } from "./dom.js";

// Drafts, selection, dialogs, and delivery to Pi. The page owns the shared state and the snapshot loader.
export function createAnnotator(view) {
  const state = view.state;
  let focusBefore;
  function quoteFor(anchor, snap = view.data()) {
    if (!snap) return undefined;
    if (anchor.kind === "file") return view.hasPath(anchor.path) ? "" : undefined;
    if (anchor.kind === "markdown" && snap.mode === "markdown" && anchor.path === snap.path) {
      return snap.blocks.find(b => b.start === anchor.start && b.end === anchor.end)?.source.slice(0, 4000);
    }
    if (anchor.kind === "diff" && snap.mode === "code") {
      const rows = snap.files
        .find(f => f.path === anchor.path)
        ?.hunks.flatMap(h => h.rows.filter(r => r[anchor.side] >= anchor.start && r[anchor.side] <= anchor.end));
      if (rows?.length === anchor.end - anchor.start + 1 && rows.length <= 100)
        return rows
          .map(r => r.text)
          .join("\n")
          .slice(0, 4000);
    }
    return undefined;
  }
  function reconcile(d) {
    if (d.snapshot === view.data().id) return d;
    const quote = quoteFor(d.anchor);
    return quote !== undefined && quote === d.quote && quote.length < 4000 ? { ...d, snapshot: view.data().id } : { ...d, stale: true };
  }
  function fileAnchor() {
    return { kind: "file", path: view.selectedPath() };
  }
  function mdAnchor(index, selection = "") {
    const block = view.data().blocks[index];
    return { kind: "markdown", path: view.data().path, start: block.start, end: block.end, selection: selection.slice(0, 4000) };
  }
  async function persist(list) {
    const current = state.current;
    const { version } = await view.api("drafts", {
      snapshot: current.data.id,
      version: current.version,
      drafts: list.map(({ stale, ...d }) => d),
    });
    current.version = version;
    current.drafts = list;
  }
  function modal(title, content) {
    const dialog = $("dialog");
    if (!dialog.open) focusBefore = document.activeElement;
    dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${esc(title)}</h2>${button("close", "", "close", "icon-btn", 'aria-label="Close dialog"')}</div>${content}`;
    dialog.setAttribute("aria-labelledby", "dialog-title");
    if (!dialog.open) dialog.showModal();
    dialog.querySelector("textarea")?.focus();
  }
  $("dialog").addEventListener("close", () => {
    if (focusBefore?.isConnected) focusBefore.focus();
  });
  function showModal(title, content) {
    modal(title, content);
  }
  function openAppearance() {
    const setting = (key, label, choices) => {
      const configured = view.configuredTheme(key, choices);
      const selected = choice(choices, view.preferences[key]);
      return `<label for="${key}">${label}</label><select class="ref" id="${key}">${opt("", `Pi default (${choices[configured]})`, selected)}${Object.entries(
        choices,
      )
        .map(([value, text]) => opt(value, text, selected))
        .join("")}</select>`;
    };
    modal(
      "Appearance",
      `<div class="appearance-settings">${setting("theme", "Interface theme", uiThemes)}${setting("markdownTheme", "Markdown preview theme", view.markdownThemes)}<p>The Markdown theme only affects the document preview. Browser choices apply to this review URL.</p></div>`,
    );
    $("theme").focus();
  }
  function openFinder() {
    modal(
      view.codeMode() ? "Find changed file" : "Find Markdown document",
      `<input class="ref finder-input" id="finder" role="combobox" aria-label="Fuzzy find file" aria-autocomplete="list" aria-expanded="true" aria-controls="finder-results" autocomplete="off" maxlength="256" placeholder="Type part of a file name or path…"><div class="finder-results" id="finder-results" role="listbox" aria-label="Matching files"></div><div class="finder-footer"><span id="finder-status" role="status"></span><span><kbd>↑</kbd> <kbd>↓</kbd> to move · <kbd>Enter</kbd> to open</span></div>`,
    );
    const input = $("finder"),
      list = $("finder-results");
    let results = [],
      active = 0;
    function select(index, scroll = false) {
      list.children[active]?.setAttribute("aria-selected", "false");
      active = index;
      const option = list.children[active];
      if (!option) {
        input.removeAttribute("aria-activedescendant");
        return;
      }
      option.setAttribute("aria-selected", "true");
      input.setAttribute("aria-activedescendant", option.id);
      if (scroll) option.scrollIntoView({ block: "nearest" });
    }
    function refresh() {
      const matches = findFiles(view.filePaths(), input.value, view.currentPath());
      results = matches.slice(0, 100);
      list.innerHTML = results
        .map(
          (path, index) =>
            `<div class="finder-option" id="finder-option-${index}" role="option" aria-selected="false" data-index="${index}" title="${esc(path)}">${icon("doc")}${view.pathLabel(path, true)}</div>`,
        )
        .join("");
      $("finder-status").textContent = !matches.length
        ? "No matching files"
        : matches.length > results.length
          ? `${results.length} of ${matches.length} matches`
          : `${matches.length} ${matches.length === 1 ? "match" : "matches"}`;
      list.scrollTop = 0;
      select(0);
    }
    function choose(index) {
      if (state.pending || results[index] === undefined) return;
      focusBefore = null;
      $("dialog").close();
      view.openFile(results[index]);
      $("main").focus();
    }
    input.addEventListener("input", refresh);
    input.addEventListener("keydown", event => {
      if (event.isComposing || !results.length) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        select(Math.min(results.length - 1, Math.max(0, active + (event.key === "ArrowDown" ? 1 : -1))), true);
      } else if (event.key === "Enter") {
        event.preventDefault();
        choose(active);
      }
    });
    list.addEventListener("click", event => {
      const option = event.target.closest("[data-index]");
      if (option) choose(Number(option.dataset.index));
    });
    refresh();
    input.focus();
  }
  $("dialog").addEventListener("cancel", e => {
    if (state.pending) e.preventDefault();
  });
  function formContent(anchor, quote, label, action, initial = "", required = true) {
    return `<form id="compose">${anchor ? `<div class="composer-anchor"><strong>${esc(where(anchor))}</strong>${quote ? `<pre>${esc(quote)}</pre>` : ""}</div>` : ""}
    <label for="body">${esc(label)}</label><textarea id="body" maxlength="4000" ${required ? "required" : ""}>${esc(initial)}</textarea><p id="form-error" class="form-error" role="alert" hidden></p><div class="dialog-actions">${button("close", "Cancel", null, "ghost")}<button class="btn primary" type="submit">${esc(action)}</button></div></form>`;
  }
  function onForm(action) {
    $("compose").addEventListener("submit", async event => {
      event.preventDefault();
      if (state.pending) return;
      const field = $("body"),
        value = field.value.trim();
      if (!value && field.required) return;
      await writeAction(() => action(value));
    });
  }
  async function writeAction(action) {
    if (state.pending) return;
    state.pending = true;
    const submit = $("compose")?.querySelector("button[type=submit]");
    if (submit) submit.disabled = true;
    try {
      await action();
      state.pending = false;
      $("dialog").close();
      view.resetSelection();
      view.render();
    } catch (error) {
      const err = $("form-error");
      if (err) {
        err.hidden = false;
        err.textContent = error.message;
      } else view.toast(error.message);
    } finally {
      state.pending = false;
      if (submit?.isConnected) submit.disabled = false;
      view.renderRail();
    }
  }
  async function send(kind, note, anchor) {
    if (kind === "review") await persist(view.drafts());
    const { message, version } = await view.api("send", { kind, note, anchor, version: state.current.version, snapshot: view.data().id });
    if (kind === "review") {
      state.current.drafts = [];
      state.current.version = version;
    }
    state.messages = [...state.messages.filter(m => m.id !== message.id), message];
    view.toast(kind === "ask" ? "Question queued for Pi." : "Review queued for Pi.");
  }
  function composer(anchor, kind = "draft", original) {
    if (!anchor.path) return;
    const quote = original?.quote ?? quoteFor(anchor);
    if (quote === undefined) {
      view.toast("Select adjacent lines on one side of the diff (up to 100).");
      return;
    }
    if (state.reattach && !original && kind !== "ask") {
      confirmReattach(anchor, quote);
      return;
    }
    const ask = kind === "ask";
    modal(
      ask ? "Ask Pi" : original ? "Edit draft" : "Add review comment",
      formContent(
        anchor,
        anchor.selection || quote,
        ask ? "Question for Pi" : "Comment",
        ask ? "Send question" : original ? "Save draft" : "Add draft",
        original?.body,
      ),
    );
    onForm(async body => {
      if (ask) await send("ask", body, anchor);
      else {
        const draft = original ? { ...original, body } : { id: crypto.randomUUID(), snapshot: view.data().id, anchor, quote, body };
        await persist(original ? view.drafts().map(d => (d.id === original.id ? draft : d)) : [...view.drafts(), draft]);
        view.toast(original ? "Draft updated." : "Draft added.");
      }
    });
  }
  function submitReview() {
    const list = view.drafts();
    if (list.some(d => d.stale)) return;
    modal(
      "Submit review to Pi",
      `<p>${list.length ? `Send ${list.length} ${list.length === 1 ? "comment" : "comments"} in one message.` : "Send an overall review note."}</p>${list.length ? `<ul class="summary-list">${list.map(d => `<li>${esc(where(d.anchor))}</li>`).join("")}</ul>` : ""}${formContent(null, null, list.length ? "Overall note (optional)" : "Overall note", "Send to Pi", "", !list.length)}`,
    );
    onForm(note => send("review", note));
  }
  function confirmReattach(anchor, quote) {
    const old = state.reattach;
    if (anchor.path !== old.anchor.path) {
      view.toast("Select a replacement in the same file.");
      return;
    }
    modal(
      "Reattach draft",
      `<p>Confirm the replacement before attaching your draft to the new snapshot.</p><div class="composer-anchor"><strong>Original · ${esc(where(old.anchor))}</strong><pre>${esc(old.anchor.selection || old.quote)}</pre></div>${formContent(anchor, anchor.selection || quote, "Comment", "Reattach draft", old.body)}`,
    );
    onForm(async body => {
      await persist(view.drafts().map(d => (d.id === old.id ? { id: d.id, snapshot: view.data().id, anchor, quote, body } : d)));
      state.reattach = null;
      view.toast("Draft reattached.");
    });
  }
  function paintMessages() {
    if (!$("conversation")) return;
    $("conversation").innerHTML = [...state.messages]
      .reverse()
      .map(
        m =>
          `<section class="conversation-item"><div class="rail-head"><strong>${esc(m.target)}</strong>${tag(m.state, m.state === "answered" ? "sent" : "amber")}</div><p>${esc(m.title)}</p>${m.reply ? `<div class="agent-reply">${esc(m.reply)}</div>` : ""}</section>`,
      )
      .join("");
  }
  function selectLines(btn, shift, keyboard) {
    const side = btn.dataset.side,
      n = Number(btn.dataset.value);
    const origin = shift && state.selection?.anchor.side === side ? state.selection.origin : n;
    const start = Math.min(n, origin),
      end = Math.max(n, origin);
    view.resetSelection();
    const anchor = { kind: "diff", path: state.file, side, start, end };
    if (quoteFor(anchor) === undefined) {
      view.toast("Select adjacent lines on one side of the diff (up to 100).");
      return;
    }
    document.querySelectorAll(`.ln[data-side="${side}"]`).forEach(el => {
      if (Number(el.dataset.value) < start || Number(el.dataset.value) > end) return;
      el.setAttribute("aria-pressed", "true");
      el.parentElement.classList.add("preview");
    });
    state.selection = { anchor, origin, element: btn };
    showSelection(btn.getBoundingClientRect(), true);
    if (keyboard) $("selection").querySelector("button")?.focus({ preventScroll: true });
  }
  function showSelection(rect, code) {
    $("selection").innerHTML =
      `<div class="selection-tools">${button("selection-comment", state.reattach ? "Reattach here" : "Comment", "plus")}${state.reattach ? "" : button("selection-ask", "Ask Pi", "comment", "ghost", view.pendingMessage() ? "disabled" : "")}</div>`;
    const tool = $("selection").firstElementChild,
      area = tool.getBoundingClientRect();
    const x = code ? rect.right + 7 : rect.left,
      y = code ? rect.bottom + 4 : rect.top - area.height - 5;
    tool.style.left = `${Math.max(8, Math.min(innerWidth - area.width - 8, x))}px`;
    tool.style.top = `${Math.max(6, Math.min(innerHeight - area.height - 6, y))}px`;
  }
  function collectSelection() {
    if (state.mode !== "markdown" || state.docMode !== "rendered" || !view.data() || $("dialog").open) return;
    view.resetSelection();
    const sel = getSelection();
    const nearest = node => (node?.nodeType === 1 ? node : node?.parentElement)?.closest(".block-content")?.parentElement;
    const start = nearest(sel?.anchorNode),
      end = nearest(sel?.focusNode),
      quote = sel?.toString().trim();
    if (!quote || !start || start !== end || sel.rangeCount !== 1) return;
    state.selection = { anchor: mdAnchor(Number(start.dataset.block), quote) };
    showSelection(sel.getRangeAt(0).getBoundingClientRect(), false);
  }
  $("selection").addEventListener("mousedown", e => e.preventDefault());
  $("selection").addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    const el = state.selection?.element;
    view.resetSelection();
    el?.focus({ preventScroll: true });
  });
  let selectionTimer;
  document.addEventListener("selectionchange", () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(collectSelection, 100);
  });
  window.addEventListener(
    "scroll",
    () => {
      const el = state.selection?.element;
      if (el?.isConnected) {
        const rect = el.getBoundingClientRect();
        if (rect.bottom > 0 && rect.top < innerHeight) showSelection(rect, true);
        else $("selection").replaceChildren();
      } else $("selection").replaceChildren();
    },
    { passive: true },
  );
  document.addEventListener("keydown", e => {
    if (e.defaultPrevented || e.isComposing || $("dialog").open || state.pending) return;
    const chord = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k";
    const slash =
      e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !e.target.closest?.("input, textarea, select, [contenteditable]");
    if (chord || slash) {
      e.preventDefault();
      openFinder();
    }
  });
  return {
    quoteFor,
    reconcile,
    openAppearance,
    openFinder,
    showModal,
    composer,
    submitReview,
    paintMessages,
    selectLines,
    writeAction,
    persist,
  };
}
