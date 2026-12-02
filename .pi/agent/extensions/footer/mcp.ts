// MCP health, inferred from the tool registry: a configured, enabled server that has registered
// tools counts as up; one without (connecting, failed, needs sign-in) as down. Tool presence is a
// proxy: a server that dropped after registering still looks up. Keys are sanitized the way pi
// does for tool prefixes.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type McpServer = { readonly name: string; readonly key: string };

export type McpHealth =
  | { readonly kind: "up" }
  | { readonly kind: "connecting"; readonly live: number; readonly total: number }
  | { readonly kind: "down"; readonly names: readonly string[] };

const mcpKey = (name: string): string => name.replace(/[^A-Za-z0-9_]/g, "_");

const readServers = (file: string): Record<string, { enabled?: boolean }> => {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")).mcpServers ?? {}) : {};
  } catch {
    return {};
  }
};

/** Enabled servers from the global and project `mcp.json`, project entries winning. */
export const enabledMcpServers = (cwd: string): readonly McpServer[] => {
  const merged = {
    ...readServers(join(homedir(), ".pi/agent/mcp.json")),
    ...readServers(join(cwd, ".pi/mcp.json")),
  };
  return Object.entries(merged)
    .filter(([, cfg]) => cfg?.enabled !== false)
    .map(([name]) => ({ name, key: mcpKey(name) }));
};

/** Missing servers count as connecting until `graceMs` after startup, then as down. */
export const mcpHealth = (
  servers: readonly McpServer[],
  pi: Pick<ExtensionAPI, "getAllTools">,
  sinceStartMs: number,
  graceMs: number,
): McpHealth => {
  const live = new Set(pi.getAllTools().flatMap(t => /^mcp__(.+?)__/.exec(t.name)?.[1] ?? []));
  const down = servers.filter(s => !live.has(s.key));
  if (down.length === 0) return { kind: "up" };
  return sinceStartMs < graceMs
    ? { kind: "connecting", live: servers.length - down.length, total: servers.length }
    : { kind: "down", names: down.map(s => s.name) };
};
