import { type CollapsedView, collapsedView } from "./collapsed-view.ts";

const LEVELS = ["persistent", "inline", "inline-until-done", "minimal", "hidden", "native"] as const;
export type Level = (typeof LEVELS)[number];
type Lead = "icon" | "dot" | "icon+dot" | "bar";

export type Config = {
  readonly collapsedView: CollapsedView;
  readonly lead: Lead;
  readonly levels: Readonly<Record<string, Level>>;
  readonly highlights: ReadonlyMap<string, boolean>;
  readonly skillReads: boolean;
  readonly inlineKeep: number;
  readonly diffLines: number;
  readonly writeLines: number;
};

const DEFAULT_LEVELS: Readonly<Record<string, Level>> = {
  edit: "inline",
  write: "inline",
  ask_user_question: "inline",
  thinking: "inline-until-done",
};

const LEADS: readonly Lead[] = ["icon", "dot", "icon+dot", "bar"];

export const readConfig = (raw: unknown): Config => {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const levels: Record<string, Level> = { ...DEFAULT_LEVELS };
  if (o.levels && typeof o.levels === "object") {
    for (const [k, v] of Object.entries(o.levels as Record<string, unknown>)) {
      if (LEVELS.includes(v as Level)) levels[k] = v as Level;
    }
  }
  const highlights = new Map<string, boolean>();
  if (o.highlights && typeof o.highlights === "object") {
    for (const [name, value] of Object.entries(o.highlights as Record<string, unknown>)) {
      if (typeof value === "boolean") highlights.set(name, value);
    }
  }
  const num = (v: unknown, d: number): number => (typeof v === "number" && v > 0 ? Math.floor(v) : d);
  return {
    collapsedView: collapsedView(o.collapsedView),
    lead: LEADS.includes(o.lead as Lead) ? (o.lead as Lead) : "icon",
    levels,
    highlights,
    skillReads: o.skillReads === true,
    inlineKeep: Math.max(1, num(o.inlineKeep, 3)),
    diffLines: num(o.diffLines, 20),
    writeLines: num(o.writeLines, 8),
  };
};

export const toolLevel = (config: Config, name: string): Level => config.levels[name] ?? "minimal";

export const foldsThinkingWith = (levelOf: (name: string) => Level, name: string | undefined): boolean => {
  if (!name) return false;
  const level = levelOf(name);
  return level === "inline" || level === "inline-until-done" || level === "minimal" || level === "persistent";
};

type ContentBlock = { readonly type?: string; readonly text?: string; readonly id?: string; readonly name?: string };

// Thinking folds into the message's first tool call only when no reply text sits between them; otherwise the fold
// would move the thinking below the reply.
export const thinkingFoldTarget = (content: readonly ContentBlock[]): ContentBlock | undefined => {
  for (const block of content) {
    if (block.type === "toolCall") return block;
    if (block.type === "text" && block.text?.trim()) return undefined;
  }
  return undefined;
};

export const TOOL_VIEWS = ["collapsed", "highlights", "expanded"] as const;
export type ToolView = (typeof TOOL_VIEWS)[number];
