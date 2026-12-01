import { readFileSync } from "node:fs";
import { join } from "node:path";

export type ActivitySettings = {
  /** Where live output from running agents appears in the widget, if anywhere. */
  outputLayout: "off" | "inline" | "stacked";
  stackedPreviewLines: number;
};

export type AgentSettings = {
  /** Model for agents whose request and definition name none; the parent's model when absent. */
  defaultModel?: string;
  maxDepth: number;
  maxLiveRuns: number;
  activityWidget: ActivitySettings;
};

const object = (value: unknown, key: string): Record<string, unknown> => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${key} must be an object`);
  }
  return value as Record<string, unknown>;
};

const integer = (value: unknown, key: string, fallback: number, min: number, max = Number.MAX_SAFE_INTEGER) => {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new Error(`${key} must be an integer from ${min} to ${max}`);
  }
  return value;
};

export const parseAgentSettings = (value: unknown): AgentSettings => {
  const config = object(value, "config");
  const activity = config.activityWidget === undefined ? {} : object(config.activityWidget, "activityWidget");
  const layout = activity.outputLayout === undefined ? "off" : activity.outputLayout;
  if (layout !== "off" && layout !== "inline" && layout !== "stacked") {
    throw new Error('activityWidget.outputLayout must be "off", "inline", or "stacked"');
  }
  const { defaultModel } = config;
  if (defaultModel !== undefined && (typeof defaultModel !== "string" || !defaultModel.trim())) {
    throw new Error("defaultModel must be a nonempty string");
  }
  return {
    ...(defaultModel === undefined ? {} : { defaultModel: defaultModel.trim() }),
    maxDepth: integer(config.maxDepth, "maxDepth", 2, 1),
    maxLiveRuns: integer(config.maxLiveRuns, "maxLiveRuns", 4, 1),
    activityWidget: {
      outputLayout: layout,
      stackedPreviewLines: integer(activity.stackedPreviewLines, "activityWidget.stackedPreviewLines", 3, 1, 5),
    },
  };
};

export const loadAgentSettings = (agentDir: string): AgentSettings => {
  const path = join(agentDir, "agents.json");
  try {
    return parseAgentSettings(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return parseAgentSettings({});
    throw new Error(`${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
};
