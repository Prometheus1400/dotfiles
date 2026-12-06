import { spawn } from "node:child_process";
import { createInterface } from "node:readline";

type Pending = { resolve: (value: unknown) => void; reject: (error: Error) => void };
export type McpClient = {
  call(tool: string, args: Record<string, unknown>, timeoutMs: number): Promise<string>;
  close(): void;
};

/** Minimal MCP stdio client (newline-delimited JSON-RPC): initialize, then tools/call. */
export const startMcp = async (command: string, args: readonly string[], timeoutMs: number): Promise<McpClient> => {
  const child = spawn(command, [...args], { stdio: ["pipe", "pipe", "ignore"] });
  const pending = new Map<number, Pending>();
  let nextId = 1;
  let closed: Error | undefined;
  const failAll = (error: Error) => {
    closed ??= error;
    for (const p of pending.values()) p.reject(closed);
    pending.clear();
  };
  child.on("error", failAll);
  child.stdin.on("error", failAll);
  child.on("exit", () => failAll(new Error("MCP server exited")));
  createInterface({ input: child.stdout }).on("line", line => {
    try {
      const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
      const entry = message.id === undefined ? undefined : pending.get(message.id);
      if (!entry || message.id === undefined) return;
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(message.error.message ?? "MCP error"));
      else entry.resolve(message.result);
    } catch {
      /* not a JSON-RPC line */
    }
  });

  const request = (method: string, params: unknown, ms: number) =>
    new Promise<unknown>((resolve, reject) => {
      if (closed) {
        reject(closed);
        return;
      }
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, ms);
      pending.set(id, {
        resolve: value => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: error => {
          clearTimeout(timer);
          reject(error);
        },
      });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  const close = () => {
    child.kill();
  };

  try {
    await request(
      "initialize",
      {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "gdoc-chips", version: "1" },
      },
      timeoutMs,
    );
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
  } catch (error) {
    close();
    throw error;
  }

  return {
    async call(tool, toolArgs, ms) {
      const result = (await request("tools/call", { name: tool, arguments: toolArgs }, ms)) as {
        isError?: boolean;
        content?: { type: string; text?: string }[];
      };
      const text = (result.content ?? []).flatMap(part => (part.type === "text" && part.text ? [part.text] : [])).join("\n");
      if (result.isError) throw new Error(text || "tool failed");
      return text;
    },
    close,
  };
};
