import { run } from "../lib/exec.ts";
import { parsePr, prLabel, samePr } from "../lib/gh.ts";
import type { Chip } from "./types.ts";

export const prChip = (url: URL): Chip | undefined => {
  const pr = parsePr(url.href, { hosts: "github.com" });
  if (!pr) return;
  const target = pr.url;
  return {
    key: `pr:${target.toLowerCase()}`,
    label: `\u{f0402} PR · ${prLabel(pr)}`,
    lookup: {
      kind: "pr",
      url: target,
      read(text) {
        const data = JSON.parse(text) as { url?: unknown; title?: unknown };
        if (typeof data?.url !== "string" || !samePr(data.url, target)) return;
        return typeof data.title === "string" ? data.title : undefined;
      },
    },
  };
};

// A paste is a read-only lookup, separate from the session PR tracker.
export const fetchPr = (url: string, cwd: string, timeoutMs: number): Promise<string> =>
  run("gh", ["pr", "view", url, "--json", "url,title"], { cwd, timeoutMs, maxBuffer: 1024 * 1024, env: { GH_HOST: "github.com" } });
