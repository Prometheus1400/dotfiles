import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isDockBlank, orderDockWidgets, spaceDockWidgets } from "./composer-layout/dock-spacing.ts";
import type { DockWidget } from "./composer-layout/roles.ts";

// Keep the live indicator after the widgets and just above the composer.
type Node = {
  kind?: string;
  children?: Node[];
  childLines?: { children: readonly DockWidget[]; parts: Parameters<typeof spaceDockWidgets>[0]; lines: readonly string[] };
  render?: (width: number) => readonly string[];
};
const PROBE = "composer-layout";
const WORKING_DOCKED = Symbol.for("kaleb.pi.working-docked");

const findParent = (root: Node, target: Node): { parent: Node; index: number } | undefined => {
  for (const [index, child] of (root.children ?? []).entries()) {
    if (child === target) return { parent: root, index };
    const deeper = findParent(child, target);
    if (deeper) return deeper;
  }
  return undefined;
};

export default function (pi: ExtensionAPI) {
  pi.on("session_start", (_event, ctx) => {
    if (ctx.mode !== "tui") return;
    // A zero-row widget below the editor locates its siblings without taking focus.
    ctx.ui.setWidget(PROBE, (tui) => {
      let disposed = false;
      let restore = () => {};
      const probe = {
        render: () => [],
        invalidate() {},
        dispose() { disposed = true; restore(); },
      };
      queueMicrotask(() => {
        if (disposed) return;
        // widgets below editor > editor > widgets above > status, as siblings in one container
        const below = findParent(tui as unknown as Node, probe);
        const row = below && findParent(tui as unknown as Node, below.parent);
        if (!row) return;
        const siblings = row.parent.children ?? [];
        const above = siblings[row.index - 2];
        const status = siblings[row.index - 3];
        if (!above?.render || !status?.render || (status as Record<symbol, unknown>)[WORKING_DOCKED]) return;
        const renderWidgets = above.render;
        const renderStatus = status.render;
        const marked = status as Record<symbol, unknown>;
        const isWorking = () => status.children?.length === 1 && status.children[0]?.kind === "working";
        marked[WORKING_DOCKED] = true;
        status.render = (width) => isWorking() ? [] : renderStatus.call(status, width);
        above.render = (width) => {
          let widgets = renderWidgets.call(above, width);
          const docked = isWorking();
          const layout = above.childLines;
          if (layout?.lines === widgets) {
            const order = orderDockWidgets(layout.children);
            const ordered = order?.map((index) => layout.parts[index]) ?? layout.parts;
            const children = order?.map((index) => layout.children[index]) ?? layout.children;
            const statusEndsWithGap = !docked && isDockBlank(renderStatus.call(status, width).at(-1));
            const parts = spaceDockWidgets(ordered, docked, statusEndsWithGap, children);
            if (parts !== layout.parts) {
              const lines = parts.flat();
              // Use the same widget positions for paint and mouse dispatch.
              above.childLines = { ...layout, children, parts, lines };
              widgets = lines;
            }
          }
          if (!docked) return widgets;
          const statusRows = renderStatus.call(status, width);
          const working = isDockBlank(statusRows[0]) ? statusRows.slice(1) : statusRows;
          const gap = working.length > 0 && !isDockBlank(working.at(-1)) ? [""] : [];
          return [...widgets, ...working, ...gap];
        };
        restore = () => {
          above.render = renderWidgets;
          status.render = renderStatus;
          delete marked[WORKING_DOCKED];
        };
      });
      return probe;
    }, { placement: "belowEditor" });
  });
  pi.on("session_shutdown", (_event, ctx) => {
    if (ctx.mode === "tui") ctx.ui.setWidget(PROBE, undefined);
  });
}
