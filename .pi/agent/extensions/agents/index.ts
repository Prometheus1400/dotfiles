import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir, type ExtensionAPI, type ExtensionContext, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { publishToolPresentation, requestQuietTranscript } from "../quiet-transcript/api.ts";
import { publishDockProvider } from "../work-dock/api.ts";
import { mountActivity } from "./activity-widget.ts";
import { browseAgents, inspectAgent } from "./browser.ts";
import { renderAgentCompletion } from "./completion-notice.ts";
import { parseAgentSettings } from "./config.ts";
import { loadDefinitions, type Definition } from "./definitions.ts";
import { isLive } from "./registry.ts";
import { listSaved } from "./saved.ts";
import { createAgentRuntime, type AgentRuntime } from "./run.ts";
import { createChild } from "./session.ts";
import {
  ANSWER_ENTRY,
  formatSupervisorQuestion,
  QUESTION_MESSAGE,
  renderSupervisorAnswer,
  renderSupervisorQuestion,
} from "./supervisor-notice.ts";
import { registerAgentTools } from "./tools.ts";

const projectRoot = (cwd: string): string => {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dirname(dir) === dir) return cwd;
  }
};

export default function agents(pi: ExtensionAPI) {
  let current: { runtime: AgentRuntime<ExtensionContext>; dispose(): Promise<void> } | undefined;
  let definitions: ReadonlyMap<string, Definition> = new Map();
  const runtime = () => {
    if (!current) throw new Error("Agents are not available for this session");
    return current.runtime;
  };
  registerAgentTools(pi, { runtime, definitions: () => definitions, canLaunch: true });
  pi.registerMessageRenderer(QUESTION_MESSAGE, renderSupervisorQuestion);
  pi.registerMessageRenderer("agents-complete", renderAgentCompletion);
  pi.registerEntryRenderer(ANSWER_ENTRY, renderSupervisorAnswer);
  publishToolPresentation(pi.events, "agent", {
    icon: "\u{f06a9}",
    color: "toolTitle",
    highlight: true,
    summarize: ({ agent, label }) => `${typeof agent === "string" ? agent : "delegate"} · ${typeof label === "string" ? label : ""}`,
  });
  publishToolPresentation(pi.events, "agent_reply", { label: "agent reply", summarize: () => "" });
  const quiet = () => requestQuietTranscript(pi.events);
  pi.registerCommand("agents", {
    description: "Browse agent runs and definitions",
    handler: async (_args, ctx) => {
      const { registry } = runtime();
      const retained = new Set(registry.snapshot().map(run => run.id));
      const saved = await listSaved(ctx.sessionManager.getSessionFile(), retained);
      await browseAgents(ctx, { ...registry, definitions, quiet, saved, agentDir: getAgentDir() });
    },
  });
  pi.on("session_start", async (_event, ctx) => {
    await current?.dispose();
    current = undefined;
    const agentDir = getAgentDir();
    const report = (error: unknown) => ctx.ui.notify(error instanceof Error ? error.message : String(error), "warning");
    const { value: settings, problems } = parseAgentSettings(pi.getSettings());
    for (const problem of problems) report(`settings.json ${problem}`);
    const loaded = loadDefinitions(agentDir, ctx.isProjectTrusted() ? projectRoot(ctx.cwd) : undefined);
    definitions = loaded.definitions;
    for (const error of loaded.errors) report(error);
    const instance: AgentRuntime<ExtensionContext> = createAgentRuntime({
      settings,
      definitions,
      onError: report,
      notify(notice) {
        switch (notice.type) {
          case "question":
            pi.sendMessage(
              {
                customType: QUESTION_MESSAGE,
                content: formatSupervisorQuestion(notice.details),
                display: true,
                details: notice.details,
              },
              { triggerTurn: true, deliverAs: "steer" },
            );
            break;
          case "answered":
            pi.appendEntry(ANSWER_ENTRY, notice.details);
            break;
          case "complete":
            pi.sendMessage(
              { customType: "agents-complete", content: notice.content, display: true, details: notice.details },
              { triggerTurn: true, deliverAs: "followUp" },
            );
            break;
        }
      },
      spawn: request =>
        createChild(
          { ...request, definition: { ...request.definition, model: request.definition.model ?? settings.defaultModel } },
          {
            agentDir,
            transcripts: settings.transcripts,
            controls:
              (deny): ExtensionFactory =>
              childPi => {
                registerAgentTools(childPi, {
                  runtime: () => instance,
                  definitions: () => loaded.definitions,
                  parentId: request.run.id,
                  deny,
                  canLaunch: request.run.depth < settings.maxDepth,
                  ask: request.ask,
                });
              },
          },
        ),
    });
    const source = { ...instance.registry, definitions, quiet };
    const activity = mountActivity(ctx, instance.registry, settings.activityWidget);
    const dock = publishDockProvider(pi.events, {
      id: "agents",
      singular: "agent",
      plural: "agents",
      snapshot: () =>
        instance.registry
          .snapshot()
          .filter(isLive)
          .map(run => ({
            // Lifecycle state and kind only, like process rows; the activity widget shows the live detail.
            id: run.id,
            parentId: run.parentId,
            label: run.label,
            status: run.state,
            secondary: "agent",
            tone: run.state === "waiting" ? "warning" : undefined,
          })),
      subscribe: instance.registry.subscribe,
      inspect: (id, inspector) => inspectAgent(inspector, source, id),
      kill(id) {
        instance.stop(id);
      },
    });
    current = {
      runtime: instance,
      async dispose() {
        dock();
        activity();
        await instance.shutdown();
      },
    };
  });
  pi.on("session_shutdown", async () => {
    const active = current;
    current = undefined;
    definitions = new Map();
    await active?.dispose();
  });
}
