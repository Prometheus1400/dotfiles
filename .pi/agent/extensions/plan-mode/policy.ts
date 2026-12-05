import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { Type, readSettings, section } from "../lib/settings.ts";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { isReadOnlyShell } from "./shell.ts";

export const config = section(
  "planMode",
  Type.Object({
    allowTools: Type.Array(Type.String({ minLength: 1 }), {
      default: [],
      description: "Exact names of additional tools trusted to be read-only in Plan mode.",
    }),
  }),
);

const builtInRead = new Set(["read", "grep", "find", "ls"]);
const forbidden = new Set([
  "edit",
  "write",
  "subagent",
  "subagent_message",
  "subagent_stop",
  "subagent_reply",
  "contact_supervisor",
  "process",
  "tool_search",
  "todo",
  "pr",
  "powershell",
]);
const toolName = /^[a-zA-Z0-9_-]+$/;

export function allowedTools(pi: ExtensionAPI, ctx: ExtensionContext, localFile: string): Set<string> {
  const names = new Set(readSettings(pi, config, ctx).allowTools);
  try {
    const data: unknown = JSON.parse(readFileSync(localFile, "utf8"));
    const list = data && typeof data === "object" && "allowTools" in data ? data.allowTools : undefined;
    if (!Array.isArray(list) || !list.every((name): name is string => typeof name === "string" && toolName.test(name))) {
      throw new Error("expected { allowTools: string[] } with exact tool names");
    }
    for (const name of list) names.add(name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") ctx.ui.notify(`Plan mode: ${localFile}: ${String(error)}`, "warning");
  }
  return names;
}

// Match Pi's edit/write path normalization before checking both the lexical and real paths.
const pathArgument = (cwd: string, path: string) => {
  const normalized = path.replace(/^@/, "").replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ");
  return resolve(cwd, normalized === "~" || normalized.startsWith("~/") ? join(homedir(), normalized.slice(1)) : normalized);
};

function resolveExistingAncestor(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(resolveExistingAncestor(parent), basename(path));
  }
}

function below(root: string, path: string): boolean {
  const rest = relative(root, path);
  return rest === "" || (rest !== ".." && !rest.startsWith(`..${sep}`) && resolve(root, rest) === path);
}

export function targetsPlans(cwd: string, path: unknown, root: string): boolean {
  if (typeof path !== "string") return false;
  const absolute = pathArgument(cwd, path);
  return below(root, absolute) || below(resolveExistingAncestor(root), resolveExistingAncestor(absolute));
}

type ToolInfo = ReturnType<ExtensionAPI["getAllTools"]>[number];
export function isPiTool(tool: ToolInfo | undefined, name: string): boolean {
  return tool?.sourceInfo.source === "builtin" && tool.sourceInfo.path === `builtin:${name}`;
}

export async function blockPlanningCall(
  name: string,
  input: Record<string, unknown>,
  tool: ToolInfo | undefined,
  allowed: ReadonlySet<string>,
): Promise<string | undefined> {
  if (name === "plan" || name === "ask_user_question") return;
  if (name === "codemode" && isPiTool(tool, "codemode")) return;
  if (builtInRead.has(name) && isPiTool(tool, name)) return;
  if (name === "bash" && isPiTool(tool, name)) {
    if (typeof input.command === "string" && (await isReadOnlyShell(input.command))) return;
    return "Plan mode only allows a narrow set of read-only shell commands. Use read/grep/find, or inspect Git with `git --no-optional-locks status` or `git --no-optional-locks diff --no-ext-diff --no-textconv`. Approve the plan or use /plan stop before running other commands.";
  }
  if (!forbidden.has(name) && name !== "bash" && name !== "codemode" && tool && !tool.reachesTools && allowed.has(name)) return;
  return `Plan mode is read-only: ${name} is not permitted. Use a read-only tool, submit with plan({action: "submit"}), or ask the user to /plan stop.`;
}
