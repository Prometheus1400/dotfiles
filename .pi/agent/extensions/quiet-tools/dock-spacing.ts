export const isDockBlank = (line: string | undefined) => line !== undefined && line.replace(/\x1b\[[0-9;:]*m/g, '').trim() === '';

type WidgetRows = readonly (readonly string[])[];

export const dockFill = Symbol.for('kaleb.pi.dock-fill');
export type DockWidget = { [dockFill]?: true };

// Keep the viewport fill above compact widgets so their content stays with the composer.
export function orderDockWidgets(children: readonly DockWidget[]): number[] | undefined {
  const fill = children.findIndex((child, index) => index > 0 && child[dockFill]);
  return fill > 1 ? [0, fill, ...children.map((_, index) => index).filter((index) => index !== 0 && index !== fill)] : undefined;
}

export function spaceDockWidgets(
  parts: WidgetRows, working: boolean, statusEndsWithGap: boolean, children: readonly DockWidget[] = [],
): WidgetRows {
  const lastVisible = parts.findLastIndex((rows) => rows.length > 0);
  let updated: (readonly string[])[] | undefined;
  parts.forEach((rows, index) => {
    let part = rows;
    if (index === 0) {
      // The first child is Pi's dock spacer. Reuse a preceding blank row if there is one.
      if (statusEndsWithGap && isDockBlank(rows[0])) part = rows.slice(1);
      else if (!statusEndsWithGap && rows.length === 0 && lastVisible > 0) part = [''];
    } else if (!children[index]?.[dockFill]) {
      // Fill components and blank-only widgets may deliberately hold the editor in place.
      const first = rows.findIndex((line) => !isDockBlank(line));
      if (first !== -1) {
        const end = working || index < lastVisible ? rows.findLastIndex((line) => !isDockBlank(line)) + 1 : rows.length;
        if (first > 0 || end < rows.length) part = rows.slice(first, end);
      }
    }
    if (part !== rows) (updated ??= [...parts])[index] = part;
  });
  return updated ?? parts;
}
