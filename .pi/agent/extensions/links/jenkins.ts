import type { Chip } from "./types.ts";

const jenkinsIcon = "\u{f013}";

const buildTabs = new Set(["console", "consoleText", "changes", "artifacts", "pipeline-graph"]);
const unsafeJobName = /[\\/\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/;

const decodeJobName = (segment: string): string | undefined => {
  try {
    const name = decodeURIComponent(segment);
    return name && name !== "." && name !== ".." && !unsafeJobName.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
};

/** Parse a build permalink on one of the `hosts` Jenkins controllers. */
export const jenkinsChip = (url: URL, hosts: readonly string[]): Chip | undefined => {
  if (url.protocol !== "https:" || !hosts.includes(url.hostname) || url.username || url.password || url.port) return undefined;

  const segments = url.pathname.split("/").slice(1);
  if (segments.at(-1) === "") segments.pop();
  if (segments.some(part => !part)) return undefined;

  const jobs: string[] = [];
  let index = 0;
  while (segments[index] === "job" && index + 1 < segments.length) {
    const name = decodeJobName(segments[index + 1]!);
    if (!name) return undefined;
    jobs.push(name);
    index += 2;
  }
  const buildPart = segments[index];
  const tab = segments.slice(index + 1);
  if (!jobs.length || !/^\d+$/.test(buildPart ?? "") || (tab.length > 0 && (tab.length !== 1 || !buildTabs.has(tab[0]!)))) return undefined;
  const buildNumber = Number(buildPart);
  if (!Number.isSafeInteger(buildNumber) || buildNumber < 1) return undefined;

  const jobPath = jobs.join("/");
  return {
    key: `jenkins:${url.hostname}:${jobPath}#${buildNumber}`,
    label: `${jenkinsIcon} Jenkins · ${jobPath} #${buildNumber}`,
  };
};
