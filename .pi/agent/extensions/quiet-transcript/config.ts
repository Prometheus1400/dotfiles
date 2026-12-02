import { decodeSection, effectiveSettings, flag, group, int, oneOf, section, Type } from "../lib/settings.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { type CollapsedView } from "./collapsed-view.ts";

const LEVELS = ["persistent", "inline", "inline-until-done", "minimal", "hidden", "native"] as const;
export type Level = (typeof LEVELS)[number];

export type PreviewRows = {
  readonly output: number;
  readonly read: number;
  readonly highlights: number;
  readonly short: number;
  readonly thinking: number;
  readonly command: number;
  readonly body: number;
};

const level = oneOf(LEVELS, "minimal", "How a tool is drawn");

const DEFAULT_LEVELS: Readonly<Record<string, Level>> = {
  edit: "inline",
  write: "inline",
  ask_user_question: "inline",
  thinking: "inline-until-done",
};

/** `settings.json` → `quietTranscript`. */
export const settings = section(
  "quietTranscript",
  group({
    collapsedView: oneOf(
      ["compact", "grouped", "auto"],
      "compact",
      "Collapsed summaries: one row, one row per tool, or grouped when the compact row would be clipped",
    ),
    lead: oneOf(["icon", "dot", "icon+dot", "bar"], "icon", "Marker at the start of an opened call"),
    skillReads: flag(false, "Label SKILL.md reads as skill calls; display only, uses the read level"),
    skillInvocations: flag(true, "Draw manually invoked skills (/skill:name) as a quiet skill row instead of Pi's boxed message"),
    redrawOnSettle: flag(false, "Fully redraw the screen when a run settles so the editor lands at the bottom after its rows fold"),
    inlineKeep: int(5, "Recent inline-until-done calls kept open during a run", { min: 1 }),
    diffLines: int(20, "Preview rows for an edit block", { min: 1 }),
    writeLines: int(8, "Preview rows for a write block", { min: 1 }),
    previewRows: group({
      output: int(12, "Output rows shown for a generic call", { min: 0 }),
      read: int(3, "Output rows shown for a read", { min: 0 }),
      highlights: int(6, "Output rows shown in a Highlights preview", { min: 0 }),
      short: int(5, "Output rows shown for bash and codemode", { min: 0 }),
      thinking: int(4, "Thinking rows shown while a message is still streaming", { min: 0 }),
      command: int(2, "Command rows shown under a bash header outside Expanded", { min: 0 }),
      body: int(12, "Rows a tool presentation may draw under its header outside Expanded", { min: 0 }),
    }),
    levels: Type.Record(Type.String(), level, {
      default: DEFAULT_LEVELS,
      description: "Level per tool name; tools not listed are minimal",
    }),
    highlights: Type.Record(Type.String(), Type.Boolean(), {
      default: {},
      description: "Override whether a successful call of that tool previews in Highlights",
    }),
  }),
);

type SettingsConfig = ReturnType<typeof decodeSection<typeof settings.schema>>["value"];

export type Config = Omit<SettingsConfig, "levels" | "highlights" | "collapsedView"> & {
  readonly collapsedView: CollapsedView;
  readonly levels: ReadonlyMap<string, Level>;
  readonly highlights: ReadonlyMap<string, boolean>;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

const isLevel = (value: unknown): value is Level => typeof value === "string" && LEVELS.includes(value as Level);

const ownEntries = (value: unknown): readonly [string, unknown][] => (isRecord(value) ? Object.entries(value) : []);

// Tool maps are open-ended, so one bad entry keeps the others and is reported on its own.
const readToolMaps = (
  raw: unknown,
  problems: string[],
): { readonly levels: ReadonlyMap<string, Level>; readonly highlights: ReadonlyMap<string, boolean> } => {
  const section = isRecord(raw) ? raw : {};
  const levels = new Map<string, Level>(Object.entries(DEFAULT_LEVELS));
  if (section.levels !== undefined && !isRecord(section.levels)) problems.push("quietTranscript.levels: expected an object");
  for (const [name, value] of ownEntries(section.levels)) {
    if (isLevel(value)) levels.set(name, value);
    else problems.push(`quietTranscript.levels.${name}: unknown level (using the default)`);
  }
  const highlights = new Map<string, boolean>();
  if (section.highlights !== undefined && !isRecord(section.highlights)) problems.push("quietTranscript.highlights: expected an object");
  for (const [name, value] of ownEntries(section.highlights)) {
    if (typeof value === "boolean") highlights.set(name, value);
    else problems.push(`quietTranscript.highlights.${name}: expected a boolean (using the default)`);
  }
  return { levels, highlights };
};

const toConfig = (value: SettingsConfig, maps: ReturnType<typeof readToolMaps>): Config => ({
  ...value,
  collapsedView: value.collapsedView,
  ...maps,
});

/** Decode a `quietTranscript` value. Invalid entries take their defaults. */
export const readConfig = (raw: unknown): Config => decodeConfig(raw).value;

/** Decode a `quietTranscript` settings value. Invalid entries take their defaults and are listed in `problems`. */
export const decodeConfig = (raw: unknown): { readonly value: Config; readonly problems: readonly string[] } => {
  const read = decodeSection(settings, { quietTranscript: raw });
  const problems = read.problems.filter(
    problem => !problem.startsWith("quietTranscript.levels") && !problem.startsWith("quietTranscript.highlights"),
  );
  const maps = readToolMaps(raw, problems as string[]);
  return { value: toConfig(read.value, maps), problems };
};

const reported = new Set<string>();

/** The effective quiet-transcript settings, warning once per problem when a UI is available. */
export const loadConfig = (pi: Pick<ExtensionAPI, "getSettings">, ctx?: ExtensionContext): Config => {
  const settingsValue = effectiveSettings(pi);
  const { value, problems } = decodeConfig(isRecord(settingsValue) ? settingsValue.quietTranscript : undefined);
  for (const problem of problems) {
    if (reported.has(problem) || !ctx?.hasUI) continue;
    reported.add(problem);
    ctx.ui.notify(`settings.json ${problem}`, "warning");
  }
  return value;
};

export const toolLevel = (config: Config, name: string): Level => config.levels.get(name) ?? "minimal";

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
