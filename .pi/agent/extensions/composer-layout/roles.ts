export const dockFill = Symbol.for('kaleb.pi.dock-fill');
export const dockActivity = Symbol.for('kaleb.pi.dock-activity');
export const dockTurnSummary = Symbol.for('kaleb.pi.dock-turn-summary');
export const dockTrailing = Symbol.for('kaleb.pi.dock-trailing');
export const dockQueue = Symbol.for('kaleb.pi.dock-queue');

export type DockWidget = { [dockFill]?: true; [dockActivity]?: true; [dockTurnSummary]?: true; [dockQueue]?: true; [dockTrailing]?: true };
