import { dockActivity, dockFill, dockTurnSummary, type DockWidget } from './roles.ts';

export const isDockBlank = (line: string | undefined) => line !== undefined && line.replace(/\x1b\[[0-9;:]*m/g, '').trim() === '';

type WidgetRows = readonly (readonly string[])[];

// Keep viewport fill above compact widgets and the turn summary below live activity.
export function orderDockWidgets(children: readonly DockWidget[]): number[] | undefined {
  const leading: number[] = [];
  const compact: number[] = [];
  const activity: number[] = [];
  const summary: number[] = [];
  children.forEach((child, index) => {
    const group = index === 0 || child[dockFill] ? leading
      : child[dockTurnSummary] ? summary : child[dockActivity] ? activity : compact;
    group.push(index);
  });
  const order = [...leading, ...compact, ...activity, ...summary];
  return order.some((index, position) => index !== position) ? order : undefined;
}

export function spaceDockWidgets(
  parts: WidgetRows, working: boolean, statusEndsWithGap: boolean, children: readonly DockWidget[] = [],
): WidgetRows {
  const lastVisible = parts.findLastIndex((rows) => rows.length > 0);
  let updated: (readonly string[])[] | undefined;
  let afterActivity = false;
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
        if (afterActivity && children[index]?.[dockTurnSummary]) part = ['', ...part];
      }
    }
    if (part.length > 0) afterActivity = !!children[index]?.[dockActivity] && !isDockBlank(part.at(-1));
    if (part !== rows) (updated ??= [...parts])[index] = part;
  });
  return updated ?? parts;
}
