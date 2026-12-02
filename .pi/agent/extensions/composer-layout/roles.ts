export const dockFill = Symbol.for("kaleb.pi.dock-fill");
export const dockActivity = Symbol.for("kaleb.pi.dock-activity");
export const dockTurnSummary = Symbol.for("kaleb.pi.dock-turn-summary");
export const dockTrailing = Symbol.for("kaleb.pi.dock-trailing");
export const dockQueue = Symbol.for("kaleb.pi.dock-queue");

type Role<K extends symbol> = { readonly [P in K]: true };

/** A widget takes at most one dock role; an unmarked widget is a reference row. */
export type DockWidget = { readonly [role: symbol]: unknown } & (
  | Role<typeof dockFill>
  | Role<typeof dockActivity>
  | Role<typeof dockTurnSummary>
  | Role<typeof dockQueue>
  | Role<typeof dockTrailing>
  | {
      readonly [dockFill]?: never;
      readonly [dockActivity]?: never;
      readonly [dockTurnSummary]?: never;
      readonly [dockQueue]?: never;
      readonly [dockTrailing]?: never;
    }
);
