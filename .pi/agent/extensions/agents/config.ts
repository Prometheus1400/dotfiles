import { decodeSection, group, int, oneOf, section, Type, type Config, type Read } from "../lib/settings.ts";

/** `settings.json` → `agents`. */
export const agentSettings = section(
  "agents",
  group({
    defaultModel: Type.Optional(
      Type.String({
        pattern: "\\S",
        description:
          "Model for agents whose request and definition name none (`provider/model` or a unique model ID); the parent's model when unset",
      }),
    ),
    maxDepth: int(2, "Deepest nesting of agents; the main session is depth 0", { min: 1 }),
    maxLiveRuns: int(4, "Live runs across the session, including waiting and nested runs", { min: 1 }),
    maxRetainedRuns: int(20, "Finished runs kept for inspection and follow-up messages; older ones are dropped", { min: 0 }),
    transcripts: oneOf(
      ["persist", "memory"],
      "persist",
      "Where child sessions live: persisted beside the parent session's file, or in memory only (always in memory when the parent session is not saved)",
    ),
    activityWidget: group({
      maxRuns: int(3, "Most runs listed in the activity widget", { min: 1 }),
      outputLayout: oneOf(
        ["off", "inline", "stacked"],
        "off",
        "Where live output from running agents appears in the widget: stacked previews under each run, one inline line, or off",
      ),
      stackedPreviewLines: int(3, "Preview rows per run in the stacked layout", { min: 1, max: 5 }),
      contextThreshold: int(70, "Context use, in percent, at which a run's row shows it", { min: 0, max: 100 }),
    }),
  }),
);

export type AgentSettings = Config<typeof agentSettings>;
export type ActivitySettings = AgentSettings["activityWidget"];

/** Decode the `agents` section of a settings object; invalid values fall back to defaults and are reported as problems. */
export const parseAgentSettings = (settings: unknown): Read<typeof agentSettings.schema> => {
  const read = decodeSection(agentSettings, settings);
  const model = read.value.defaultModel?.trim();
  const { defaultModel: _, ...rest } = read.value;
  return { ...read, value: model ? { ...rest, defaultModel: model } : rest };
};
