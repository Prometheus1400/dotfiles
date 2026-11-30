export const dockFill = Symbol.for('kaleb.pi.dock-fill');
export const dockActivity = Symbol.for('kaleb.pi.dock-activity');
export const dockTurnSummary = Symbol.for('kaleb.pi.dock-turn-summary');

export type DockWidget = { [dockFill]?: true; [dockActivity]?: true; [dockTurnSummary]?: true };
