import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import type { ToolResultMessage } from "@earendil-works/pi-ai";

export type Mutation = { readonly tool: "edit" | "write"; readonly path: string; readonly result: ToolResultMessage };

/** Successful `edit` and `write` calls on a branch, in the order their results arrived. `path` is the raw argument. */
export function* successfulMutations(branch: readonly SessionEntry[]): Generator<Mutation> {
  const calls = new Map<string, { tool: Mutation["tool"]; path: string }>();
  for (const entry of branch) {
    if (entry.type !== "message") continue;
    const message = entry.message;
    if (message.role === "assistant") {
      for (const part of message.content) {
        if (part.type !== "toolCall" || (part.name !== "edit" && part.name !== "write")) continue;
        const path: unknown = part.arguments.path;
        if (typeof path === "string") calls.set(part.id, { tool: part.name, path });
      }
    } else if (message.role === "toolResult" && !message.isError) {
      const call = calls.get(message.toolCallId);
      if (call) yield { ...call, result: message };
    }
  }
}
