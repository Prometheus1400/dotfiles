import { isLive, type Run } from "./registry.ts";
import { singleLine } from "./text.ts";

const elapsed = (ms: number): string => {
  const seconds = Math.max(0, Math.floor(ms / 1_000));
  const hours = Math.floor(seconds / 3_600);
  const minutes = Math.floor(seconds / 60) % 60;
  return [hours ? `${hours}h` : "", minutes ? `${minutes}m` : "", `${seconds % 60}s`].filter(Boolean).join(" ");
};
const bounded = (text: string, limit: number): string => {
  const plain = singleLine(text);
  return plain.length <= limit ? plain : `${plain.slice(0, limit - 1)}…`;
};

export const describeRunStatus = <Session>(run: Run<Session>, now: number, includeOutput: boolean): string => {
  const live = isLive(run);
  const activity = "activity" in run ? run.activity : undefined;
  const tools = run.state === "running" ? activity?.activeTools ?? [] : [];
  const phase = run.state === "waiting" ? ` (waiting for supervisor for ${elapsed(now - run.stateSince)})`
    : run.state === "running" && !tools.length && activity ? ` (${bounded(activity.status, 120)})`
    : "";
  const lines = [
    `${bounded(run.agent, 80)} · ${bounded(run.label, 160)} · ${run.state}${phase}`,
    `Run ID: ${run.id}`,
    `${live ? "Elapsed" : "Duration"}: ${elapsed((live ? now : run.stateSince) - run.startedAt)}`,
  ];
  if (tools.length) {
    const calls = tools.slice(0, 5).map(({ name, startedAt }) => `${bounded(name, 80)} (${elapsed(now - startedAt)})`);
    if (tools.length > calls.length) calls.push(`+${tools.length - calls.length} more`);
    lines.push(`Active tools: ${calls.join(", ")}`);
  }
  if (live) {
    lines.push(run.lastActivityAt === undefined ? "No activity observed yet" : `Last activity: ${elapsed(now - run.lastActivityAt)} ago`);
    if (activity?.lastOutputAt !== undefined) lines.push(`Last output: ${elapsed(now - activity.lastOutputAt)} ago`);
  }
  if (run.state === "failed") lines.push(`Error: ${bounded(run.error, 512)}`);
  if (includeOutput) {
    const tail = activity?.output.slice(-5).map((line) => bounded(line, 512)).filter(Boolean) ?? [];
    if (tail.length) lines.push("", "Recent output (latest observed preview):", ...tail);
    else lines.push("No output observed");
  }
  return lines.join("\n");
};
