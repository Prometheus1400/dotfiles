import { applyUiTheme, choice, defaultUiTheme, osTheme, preferenceKey, readPreferences, uiThemes, writePreference } from "./appearance.js";
import { createSessionFetch, pollMs as defaultPollMs } from "./session.js";

const $ = id => document.getElementById(id);
const capability = location.hash.slice(1);
let pacing = { pollMs: defaultPollMs, requestTimeoutMs: undefined };
const sessionFetch = createSessionFetch(capability, {
  epoch: document.querySelector("meta[name=pi-session]")?.content,
  timeoutMs: () => pacing.requestTimeoutMs,
});
// Code and Markdown links return to the view the review page last recorded in the query.
{
  const [folder, ...rest] = location.search.slice(1).split("&");
  const pick = keys => rest.filter(part => !keys.some(key => part.startsWith(`${key}=`)));
  const md = rest.find(part => part.startsWith("md="));
  $("code-link").search = `?${[folder, ...pick(["md", "view"]), "view=code"].join("&")}`;
  $("markdown-link").search = `?${[folder, ...pick(["md", "view"]), md ?? "md="].join("&")}`;
  $("code-link").hash = $("markdown-link").hash = capability;
}
// The query starts with the launch folder's name; the review page appends its view after `&`.
const dir = decodeURIComponent(location.search.slice(1).split("&")[0]);
if (dir) document.title = `${dir} · ${document.title}`;

const format = new Intl.NumberFormat();
const tokens = value => (value == null ? "Unknown" : format.format(value));
const time = value => (value == null ? "Unknown time" : new Date(value).toLocaleString());
const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const requestMetrics = [
  ["input", "Uncached input"],
  ["read", "Cache read"],
  ["write", "Cache write"],
  ["output", "Output"],
];
const roleColors = {
  system: "system",
  user: "user",
  assistant: "assistant",
  toolResult: "tool",
  bashExecution: "tool",
  compactionSummary: "summary",
  branchSummary: "summary",
};
const roleName = role =>
  ({ toolResult: "Tool result", bashExecution: "Shell output", compactionSummary: "Compaction summary", branchSummary: "Branch summary" })[
    role
  ] ?? role.charAt(0).toUpperCase() + role.slice(1);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const list = entries => {
  const dl = el("dl");
  for (const [label, value] of entries) {
    const term = el("dt");
    term.append(label);
    dl.append(term, el("dd", value));
  }
  return dl;
};
const svg = (tag, attrs = {}) => {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
};
function swatch(label, color) {
  const key = el("span", undefined, "context-key");
  const mark = el("span", undefined, "context-swatch");
  mark.dataset.color = color;
  mark.setAttribute("aria-hidden", "true");
  key.append(mark, document.createTextNode(label));
  return key;
}
function stack(segments, scale) {
  if (!(scale > 0) || segments.some(([, value]) => value == null)) return null;
  const bar = svg("svg", { viewBox: "0 0 100 10", preserveAspectRatio: "none", class: "context-stack", "aria-hidden": "true" });
  let offset = 0;
  for (const [color, count] of segments) {
    const width = (100 * count) / scale;
    if (width > 0) bar.append(svg("rect", { x: offset, width, height: 10, "data-color": color }));
    offset += width;
  }
  return bar;
}
const segmentsFor = request => requestMetrics.map(([key]) => [key, request[key]]);
const hitRate = request => (request?.prompt > 0 && request.read != null ? `${Math.round((100 * request.read) / request.prompt)}%` : null);
async function api(path, options = {}) {
  const { grant, body, keepalive } = options;
  const headers = {};
  if (grant) headers["X-Pi-Inspection"] = grant;
  if (body) headers["Content-Type"] = "application/json";
  const response = await sessionFetch(path, { method: body ? "POST" : "GET", headers, body: body && JSON.stringify(body), keepalive });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "Dashboard request failed.");
  return result;
}
function connection(live) {
  $("signal").dataset.connected = String(live);
  $("connection").textContent = live ? "Live" : "Offline";
  $("connection").title = live ? "Pi session connected" : "Pi session disconnected";
}
function showError(text) {
  $("error").hidden = !text;
  $("error").textContent = text;
}
function progress(value, max, label) {
  const bar = el("progress");
  bar.max = Math.max(1, max);
  bar.value = value;
  bar.setAttribute("aria-label", label);
  return bar;
}
function paintCurrent({ workspace, model, occupancy, breakdown }) {
  $("workspace").textContent = [workspace, model?.name || model?.id].filter(Boolean).join(" · ");
  const n = occupancy?.tokens,
    max = occupancy?.window;
  const metrics = el("div", undefined, "context-occupancy");
  metrics.append(el("strong", occupancy?.percent == null ? "Unavailable" : `${occupancy.percent.toFixed(1)}%`, "context-metric"));
  if (n != null || max != null) metrics.append(el("span", `${tokens(n)} / ${tokens(max)} tokens`, "context-meta"));
  const nodes = [metrics];
  if (n != null && max > 0) nodes.push(progress(n, max, "Context window occupancy"));
  if (occupancy?.percent != null) nodes.push(el("p", "Pi’s estimate for the selected model", "context-meta"));
  $("occupancy").replaceChildren(...nodes);
  const source =
    breakdown.source === "observed"
      ? `Observed at Pi’s context hook · ${time(breakdown.at)}`
      : "Reconstructed from the active session branch";
  const groups = [...breakdown.groups].sort((a, b) => b.tokens - a.tokens);
  const bar = stack(
    groups.map(g => [roleColors[g.role] ?? "other", g.tokens]),
    groups.reduce((total, g) => total + g.tokens, 0),
  );
  const composition = $("composition");
  composition.replaceChildren(el("p", `${source}. Share of estimated text tokens; excludes images.`, "context-meta"));
  if (bar) composition.append(bar);
  composition.append(
    groups.length
      ? list(
          groups.map(g => [
            swatch(`${roleName(g.role)} · ${format.format(g.messages)} msg`, roleColors[g.role] ?? "other"),
            `≈${tokens(g.tokens)}`,
          ]),
        )
      : el("p", "No context messages."),
  );
}
function requestStats(request) {
  return list([
    ...requestMetrics.map(([key, label]) => [swatch(label, key), tokens(request[key])]),
    ["Cache read share", request.prompt === 0 ? "Not applicable" : (hitRate(request) ?? "Unknown")],
    ["Context after response (estimate)", tokens(request.contextAfterEstimate)],
  ]);
}
const sizeOf = request => (request?.prompt != null && request.output != null ? request.prompt + request.output : null);
const boundaryLabels = { model: "Model selection", compact: "Compaction", warm: "Cache warm" };
const boundarySymbols = { model: "◆", compact: "▲", warm: "●" };
function paintChart(history) {
  const target = $("timeline-chart");
  const items = history
    .flatMap(item => (item.kind === "turn" ? item.requests.map((request, index) => ({ ...request, kind: "request", index })) : [item]))
    .sort((a, b) => a.order - b.order)
    .slice(-36);
  if (!items.length) {
    target.replaceChildren();
    return;
  }
  const peak = Math.max(1, ...items.map(item => (item.kind === "request" ? (sizeOf(item) ?? 0) : 0)));
  const unit = 10 ** Math.floor(Math.log10(peak));
  const max = Math.ceil(peak / unit) * unit;
  const width = 20 * Math.max(12, items.length);
  const step = width / items.length;
  const height = 116;
  const graph = svg("svg", {
    class: "context-graph",
    viewBox: `0 0 ${width} ${height}`,
    preserveAspectRatio: "none",
    role: "group",
    "aria-label": "Recent requests and session events, oldest on the left. Select a mark to jump to its details.",
  });
  for (const y of [1, height / 2, height - 1]) graph.append(svg("line", { x1: 0, x2: width, y1: y, y2: y, class: "context-gridline" }));
  items.forEach((item, i) => {
    const x = i * step + step / 2;
    const id = `event-${item.id}`;
    const group = svg("a", { href: `#${id}`, class: "context-chart-link", "data-event": item.id });
    const label = svg("title");
    const size = item.kind === "request" ? sizeOf(item) : null;
    const description =
      item.kind !== "request"
        ? boundaryLabels[item.kind]
        : [
            item.index ? `Follow-up ${item.index}` : "First request",
            size == null ? "Total usage unavailable" : `${tokens(size)} tokens`,
            ...requestMetrics.map(([key, name]) => `${name} ${tokens(item[key])}`),
          ].join(" · ");
    label.textContent = `${description} · ${time(item.at)}`;
    group.setAttribute("aria-label", label.textContent);
    group.append(label, svg("rect", { x: i * step, width: step, height, class: "context-chart-hit" }));
    group.addEventListener("click", event => {
      event.preventDefault();
      const row = $(id);
      if (!row) return;
      const details = row.closest("details");
      if (details) details.open = true;
      row.focus({ preventScroll: true });
      row.scrollIntoView({ block: "center" });
    });
    if (item.kind !== "request") {
      group.append(svg("line", { x1: x, x2: x, y1: 15, y2: height, class: "context-event", "data-color": item.kind }));
      const shape = { model: `M${x} 3l3 4-3 4-3-4Z`, compact: `M${x} 3l4 8h-8Z`, warm: `M${x - 3} 7a3 4 0 1 0 6 0a3 4 0 1 0 -6 0Z` }[
        item.kind
      ];
      group.append(svg("path", { d: shape, class: "context-event-marker", "data-color": item.kind }));
    } else if (size == null) {
      group.append(svg("path", { d: `M${x - 3} ${height - 9}l6 6m0-6-6 6`, class: "context-unknown" }));
    } else if (size === 0) {
      group.append(svg("path", { d: `M${x - 2} ${height - 4}h4`, class: "context-zero" }));
    } else {
      let y = height - 1;
      for (const [key, value] of segmentsFor(item)) {
        const barHeight = ((height - 2) * value) / max;
        y -= barHeight;
        if (barHeight > 0) group.append(svg("rect", { x: x - 6, y, width: 12, height: barHeight, "data-color": key }));
      }
    }
    graph.append(group);
  });
  const scale = el("div", undefined, "context-axis");
  scale.setAttribute("aria-hidden", "true");
  for (const value of [max, max / 2, 0]) scale.append(el("span", compact.format(value)));
  const plot = el("div", undefined, "context-plot");
  const scroll = el("div", undefined, "context-plot-scroll");
  graph.classList.toggle("is-dense", items.length > 12);
  scroll.append(graph);
  plot.append(scale, scroll);
  const caption = el("div", undefined, "context-chart-caption");
  caption.append(
    el("span", "Earlier"),
    el("span", `Last ${items.length} ${items.length === 1 ? "event" : "events"}`, "context-chart-count"),
    el("span", "Most recent"),
  );
  const legend = el("div", undefined, "context-legend");
  legend.append(...requestMetrics.map(([key, label]) => swatch(label, key)));
  for (const kind of Object.keys(boundaryLabels))
    if (items.some(item => item.kind === kind)) {
      const marker = el("span", undefined, "context-key");
      const mark = el("span", boundarySymbols[kind], "context-event-key");
      mark.dataset.color = kind;
      mark.setAttribute("aria-hidden", "true");
      marker.append(mark, document.createTextNode(boundaryLabels[kind]));
      legend.append(marker);
    }
  if (items.some(item => item.kind === "request" && sizeOf(item) == null)) legend.append(el("span", "× Usage unavailable"));
  if (items.some(item => item.kind === "request" && sizeOf(item) === 0)) legend.append(el("span", "• Zero tokens"));
  const oldScroll = target.querySelector(".context-plot-scroll");
  const offset = oldScroll && oldScroll.scrollLeft + oldScroll.clientWidth < oldScroll.scrollWidth - 2 ? oldScroll.scrollLeft : Infinity;
  const focusedEvent = target.contains(document.activeElement) ? document.activeElement.dataset.event : undefined;
  target.replaceChildren(plot, caption, legend);
  scroll.scrollLeft = Math.min(offset, scroll.scrollWidth - scroll.clientWidth);
  if (focusedEvent) [...graph.querySelectorAll("a")].find(link => link.dataset.event === focusedEvent)?.focus({ preventScroll: true });
}
function paintTimeline({ items, total }) {
  paintChart(items);
  const target = $("timeline");
  const opened = new Set([...target.querySelectorAll("details[open]")].map(node => node.dataset.id));
  const max = items.reduce((n, item) => (item.kind === "turn" ? Math.max(n, sizeOf(item.requests[0]) ?? 0) : n), 1);
  const nodes = [];
  if (!total) nodes.push(el("p", "No requests or session events yet.", "context-muted"));
  if (items.length < total) nodes.push(el("p", `Showing the most recent ${items.length} of ${total} events.`, "context-muted"));
  for (const item of [...items].reverse()) {
    const when = time(item.at);
    if (item.kind !== "turn") {
      const event = el("p", undefined, "context-boundary");
      event.id = `event-${item.id}`;
      event.tabIndex = -1;
      const badge = el("strong", `${boundarySymbols[item.kind]} ${boundaryLabels[item.kind]}`, "context-event-key");
      badge.dataset.color = item.kind;
      const detail =
        item.kind === "compact"
          ? `${tokens(item.tokensBefore)} tokens before`
          : `${item.provider}/${item.model}${item.kind === "warm" ? ` · ${tokens(item.usage.read)} read` : ""}`;
      event.append(badge, document.createTextNode(` · ${detail} · ${when}`));
      nodes.push(event);
      continue;
    }
    const details = el("details", undefined, "context-turn");
    details.dataset.id = item.id;
    details.open = opened.has(item.id);
    const first = item.requests[0],
      size = sizeOf(first);
    const summary = el("summary", `${when} · ${item.requests.length} ${item.requests.length === 1 ? "request" : "requests"}`);
    if (first) {
      const hit = hitRate(first);
      const stats = el(
        "span",
        `${size == null ? "First request: usage unknown" : `First request: ${tokens(size)} tokens`}${hit == null ? "" : ` · ${hit} cache read`}`,
        "context-turn-stats",
      );
      const bar = size != null && stack(segmentsFor(first), max);
      if (bar) stats.append(bar);
      summary.append(stats);
    }
    const requests = el("div", undefined, "context-requests");
    if (!first) requests.append(el("p", "No recorded model response.", "context-muted"));
    const turnMax = item.requests.reduce((peak, request) => Math.max(peak, sizeOf(request) ?? 0), 1);
    item.requests.forEach((request, index) => {
      const node = el("section", undefined, "context-request");
      node.id = `event-${request.id}`;
      node.tabIndex = -1;
      node.append(
        el("strong", index ? `Follow-up ${index}` : "First request"),
        el("p", `${request.provider}/${request.model} · ${request.status} · Recorded ${time(request.at)}`, "context-meta"),
      );
      const bar = stack(segmentsFor(request), turnMax);
      if (bar) node.append(bar);
      node.append(requestStats(request));
      requests.append(node);
    });
    details.append(summary, requests);
    nodes.push(details);
  }
  target.replaceChildren(...nodes);
}

let grant,
  lastUsage,
  lastContent,
  disposed = false,
  timer;
function clearPreviews() {
  const prior = grant;
  grant = undefined;
  lastContent = undefined;
  $("previews").replaceChildren();
  $("inspect").setAttribute("aria-pressed", "false");
  $("inspect").textContent = "Inspect content";
  return prior;
}
async function disable(prior) {
  if (prior) await api("context/inspection", { body: { enabled: false, grant: prior }, keepalive: true }).catch(() => {});
}
async function loadPreviews(current) {
  const data = await api("context/content", { grant: current });
  if (grant !== current || disposed) return;
  const key = JSON.stringify(data);
  if (key === lastContent) return;
  lastContent = key;
  const nodes = [
    el(
      "p",
      `${data.source === "observed" ? `Observed at Pi’s context hook · ${time(data.at)}` : "Reconstructed from the active session branch"} · showing ${data.messages.length} of ${data.total} messages`,
      "context-meta",
    ),
  ];
  data.messages.forEach(message => {
    const details = el("details", undefined, "context-preview");
    details.append(
      el("summary", `${message.role}${message.tool ? ` · ${message.tool}` : ""}${message.truncated ? " · truncated" : ""}`),
      el("pre", message.text || "(No previewable text)"),
    );
    nodes.push(details);
  });
  $("previews").replaceChildren(...nodes);
}
$("inspect").addEventListener("click", async () => {
  $("inspect").disabled = true;
  try {
    if (grant) await disable(clearPreviews());
    else {
      const result = await api("context/inspection", { body: { enabled: true } });
      if (disposed) {
        await disable(result.grant);
        return;
      }
      grant = result.grant;
      $("inspect").setAttribute("aria-pressed", "true");
      $("inspect").textContent = "Hide content";
      await loadPreviews(grant);
    }
  } catch (error) {
    void disable(clearPreviews());
    showError(error.message);
  } finally {
    $("inspect").disabled = false;
  }
});
async function poll() {
  if (disposed) return;
  try {
    const result = await api("context/usage");
    if (disposed) return;
    const key = JSON.stringify(result);
    if (key !== lastUsage?.key) {
      const timeline = JSON.stringify(result.timeline);
      paintCurrent(result);
      if (timeline !== lastUsage?.timeline) paintTimeline(result.timeline);
      lastUsage = { key, timeline };
    }
    connection(true);
    showError("");
    const current = grant;
    if (current)
      try {
        await loadPreviews(current);
      } catch (error) {
        if (grant === current) {
          void disable(clearPreviews());
          showError(error.message);
        }
      }
  } catch (error) {
    connection(false);
    void disable(clearPreviews());
    showError(error instanceof TypeError ? "Could not connect. Open the current /dashboard URL from Pi." : error.message);
  } finally {
    if (!disposed) timer = setTimeout(poll, pacing.pollMs);
  }
}
window.addEventListener("pagehide", () => {
  disposed = true;
  clearTimeout(timer);
  void disable(clearPreviews());
});
window.addEventListener("pageshow", event => {
  if (event.persisted) {
    disposed = false;
    void poll();
  }
});
let configuredTheme = defaultUiTheme;
let preferredTheme = choice(uiThemes, readPreferences().theme);
const themeSelect = $("theme");
function applyAppearance() {
  applyUiTheme(preferredTheme || configuredTheme);
  themeSelect.options[0].text = `Pi default (${uiThemes[configuredTheme]})`;
  themeSelect.value = preferredTheme;
}
themeSelect.append(new Option("", ""), ...Object.entries(uiThemes).map(([value, label]) => new Option(label, value)));
$("appearance").addEventListener("click", () => $("appearance-dialog").showModal());
$("appearance-dialog").addEventListener("close", () => $("appearance").focus());
themeSelect.addEventListener("change", () => {
  preferredTheme = themeSelect.value;
  writePreference("theme", preferredTheme);
  applyAppearance();
});
osTheme.addEventListener("change", applyAppearance);
window.addEventListener("storage", event => {
  if (event.key !== preferenceKey && event.key !== null) return;
  preferredTheme = choice(uiThemes, readPreferences().theme);
  applyAppearance();
});
applyAppearance();
void api("appearance")
  .then(defaults => {
    configuredTheme = choice(uiThemes, defaults?.theme) || defaultUiTheme;
    if (Number.isFinite(defaults?.pollMs)) pacing = { ...pacing, pollMs: defaults.pollMs };
    if (Number.isFinite(defaults?.requestTimeoutMs)) pacing = { ...pacing, requestTimeoutMs: defaults.requestTimeoutMs };
    applyAppearance();
  })
  .catch(() => {});
void poll();
