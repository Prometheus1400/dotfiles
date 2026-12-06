import type { Chip } from "./types.ts";

const kindLabels = {
  document: "\u{f0219} Doc",
  spreadsheets: "\u{f021b} Sheet",
  presentation: "\u{f0227} Slides",
} as const;

/** Some Drive servers wrap third-party file names in an `untrusted-data` notice; keep only the name. */
export const cleanTitle = (name: string): string =>
  name
    .replace(/«untrusted-data»\s*([\s\S]*?)\s*«\/untrusted-data»[\s\S]*/, "$1")
    .replace(/\s+/g, " ")
    .trim();

/** A Docs, Sheets, or Slides chip; with `titles` it also looks up the file title over the Drive server. */
export const docsChip = (url: URL, titles = true): Chip | undefined => {
  if (url.origin !== "https://docs.google.com") return;
  const match = /^\/(document|spreadsheets|presentation)\/d\/([\w-]+)(?:\/|$)/.exec(url.pathname);
  if (!match) return;
  const kind = match[1];
  const id = match[2];
  if (!kind || !id) return;
  return {
    key: id,
    label: kindLabels[kind as keyof typeof kindLabels],
    ...(titles && {
      lookup: {
        kind: "drive",
        tool: "get_file",
        args: { fileId: id },
        read(text) {
          const data = JSON.parse(text) as { name?: unknown };
          return (typeof data?.name === "string" && cleanTitle(data.name)) || undefined;
        },
      },
    }),
  };
};
