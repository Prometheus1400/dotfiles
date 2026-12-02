import { resolve } from "node:path";
import { Type } from "typebox";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isThinking, THINKING, type Definition, type Denials } from "./definitions.ts";
import type { AgentRuntime, ToolResponse } from "./run.ts";
import { singleLine } from "./text.ts";

const asResult = ({ text, id, error }: ToolResponse) => {
  if (error) throw new Error(text);
  return { content: [{ type: "text" as const, text }], details: id ? { id } : {} };
};
const id = Type.String({ minLength: 1, description: "Opaque run ID returned by agent" });
export const registerAgentTools = (
  pi: ExtensionAPI,
  scope: {
    runtime(): AgentRuntime<ExtensionContext>;
    definitions(): ReadonlyMap<string, Definition>;
    parentId?: string;
    deny?: Denials;
    canLaunch: boolean;
    ask?: (question: string, context?: string, signal?: AbortSignal) => Promise<string>;
  },
) => {
  const allowed = (name: string) => !scope.deny?.tools.includes(name);
  if (scope.canLaunch && allowed("agent")) {
    pi.registerTool({
      name: "agent",
      label: "Agent",
      description:
        "Assign a task to an agent. Work directly on routine tasks. Delegate when independent work can run in parallel, a review benefits from a second perspective, or the user asks for it. Prefer one agent; use more only for distinct assignments. Reuse an existing agent for follow-ups with agent_message. The root defaults to background; nested runs are foreground only.",
      parameters: Type.Object({
        task: Type.String({ minLength: 1, description: "Assignment and all context the agent needs; it will not see this conversation" }),
        label: Type.String({ minLength: 1, description: "Short display label, not sent to the child" }),
        agent: Type.Optional(Type.String({ description: "Agent definition name; defaults to delegate" })),
        model: Type.Optional(Type.String({ description: "Model override: provider/model or unique model ID" })),
        thinking: Type.Optional(Type.Union(THINKING.map(level => Type.Literal(level)))),
        cwd: Type.Optional(Type.String({ description: "Working directory relative to this session or absolute" })),
        background: Type.Optional(Type.Boolean()),
      }),
      async execute(_call, params, signal, _update, ctx) {
        const thinking = params.thinking;
        if (thinking !== undefined && !isThinking(thinking)) throw new Error("Unknown thinking level");
        return asResult(
          await scope
            .runtime()
            .launch(
              { ...params, thinking, cwd: resolve(ctx.cwd, params.cwd ?? ".") },
              { context: ctx, parentId: scope.parentId, deny: scope.deny },
              signal,
            ),
        );
      },
    });
    pi.on("before_agent_start", event => {
      const definitions = [...scope.definitions().values()];
      if (definitions.length) {
        event.systemPromptOptions.sections.agent_definitions = `Available agents:\n${definitions.map(def => `- ${def.name}: ${singleLine(def.description)}`).join("\n")}`;
      }
    });
  }
  if (scope.canLaunch && allowed("agent_message")) {
    pi.registerTool({
      name: "agent_message",
      label: "Agent message",
      description: "Steer one of your running agents or resume a completed run in its original context.",
      parameters: Type.Object({ id, message: Type.String({ minLength: 1 }) }),
      async execute(_call, params, signal) {
        return asResult(await scope.runtime().message(params.id, params.message, scope.parentId, signal));
      },
    });
  }
  if (scope.canLaunch && allowed("agent_status")) {
    pi.registerTool({
      name: "agent_status",
      label: "Agent status",
      description:
        "Inspect one of your agent runs without interrupting it. Shows the current state, active tools and their elapsed time, and how recently activity was observed. Check on demand when a run takes longer than expected; do not repeatedly poll.",
      parameters: Type.Object({
        id,
        includeOutput: Type.Optional(
          Type.Boolean({ description: "Include a short preview of the most recent observed output; defaults to false" }),
        ),
        includeActions: Type.Optional(
          Type.Boolean({
            description: "Include the run's latest tool calls, one line each with whether they succeeded; defaults to false",
          }),
        ),
      }),
      async execute(_call, params) {
        return asResult(scope.runtime().status(params.id, params.includeOutput, scope.parentId, params.includeActions));
      },
    });
  }
  if (scope.canLaunch && allowed("agent_stop")) {
    pi.registerTool({
      name: "agent_stop",
      label: "Agent stop",
      description: "Stop one of your active agents and all its descendants.",
      parameters: Type.Object({ id }),
      async execute(_call, params) {
        return asResult(scope.runtime().stop(params.id, scope.parentId));
      },
    });
  }
  if (scope.parentId === undefined && allowed("agent_reply")) {
    pi.registerTool({
      name: "agent_reply",
      label: "Agent reply",
      description: "Answer an agent's pending supervisor question. Ask the user first when the choice is theirs.",
      parameters: Type.Object({ questionId: Type.String({ minLength: 1 }), answer: Type.String({ minLength: 1 }) }),
      async execute(_call, params) {
        return asResult(scope.runtime().reply(params.questionId, params.answer));
      },
    });
  }
  const ask = scope.ask;
  if (ask && allowed("contact_supervisor")) {
    pi.registerTool({
      name: "contact_supervisor",
      label: "Contact supervisor",
      description: "Ask the root session for a decision and wait for a reply. Unavailable while the root waits on a foreground agent.",
      parameters: Type.Object({ question: Type.String({ minLength: 1 }), context: Type.Optional(Type.String()) }),
      async execute(_call, params, signal) {
        return asResult({ text: await ask(params.question, params.context, signal) });
      },
    });
  }
};
