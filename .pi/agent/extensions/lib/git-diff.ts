export type Side = "old" | "new";
export type Row = { kind: "context" | "add" | "del"; old: number | null; new: number | null; text: string; html?: string };
export type Hunk = { header: string; rows: Row[] };
export type Change = { path: string; oldPath?: string; status: string; hunks: Hunk[]; notice?: string; fingerprint?: string; deferred?: boolean };

export function parseHunks(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let hunk: Hunk | undefined;
  let old = 0,
    fresh = 0,
    oldLeft = 0,
    newLeft = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("@@ ")) {
      const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (!match) throw new Error("Unsupported diff hunk.");
      if (oldLeft || newLeft) throw new Error("Incomplete diff hunk.");
      old = Number(match[1]);
      fresh = Number(match[3]);
      oldLeft = Number(match[2] ?? 1);
      newLeft = Number(match[4] ?? 1);
      hunk = { header: line, rows: [] };
      hunks.push(hunk);
    } else if (hunk && (oldLeft || newLeft) && /^[ +\-]/.test(line)) {
      const kind = line[0] === "+" ? "add" : line[0] === "-" ? "del" : "context";
      if ((kind !== "add" && oldLeft-- <= 0) || (kind !== "del" && newLeft-- <= 0)) throw new Error("Invalid diff hunk length.");
      hunk.rows.push({ kind, old: kind === "add" ? null : old++, new: kind === "del" ? null : fresh++, text: line.slice(1) });
    }
  }
  if (oldLeft || newLeft) throw new Error("Incomplete diff hunk.");
  return hunks;
}

export function parseGitDiff(output: string): Change[] {
  if (!output) return [];
  const split = output.indexOf("\0\0");
  const headers = (split < 0 ? output.replace(/\0$/, "") : output.slice(0, split)).split("\0");
  // Content rows always have a diff prefix, so this separator cannot occur inside a hunk.
  const patches =
    split < 0
      ? []
      : output
          .slice(split + 2)
          .split(/(?=^diff --(?:git|cc|combined) )/m)
          .filter(p => p.startsWith("diff --git "));
  const files: Change[] = [];
  let next = 0;
  for (let i = 0; i < headers.length; i += 2) {
    const header = headers[i]!,
      path = headers[i + 1];
    if (!path || !header.startsWith(":")) throw new Error("Invalid Git diff headers.");
    const status = header.split(" ").at(-1)!;
    if (header.startsWith("::") || status === "U") {
      files.push({ path, status: "U", hunks: [], notice: "Unmerged file. Resolve the conflict to review a two-sided diff." });
      continue;
    }
    const patch = patches[next++];
    if (!patch) throw new Error("Git returned inconsistent file and patch lists.");
    // Git emits deletion and addition patches for a single file type change.
    const hunks = parseHunks(patch);
    if (status === "T" && patches[next]?.split("\n", 2)[1]?.startsWith("new file mode ")) hunks.push(...parseHunks(patches[next++]!));
    files.push({ path, status, hunks, notice: hunks.length ? undefined : "No text diff (binary, file type, or mode change)." });
  }
  if (next !== patches.length) throw new Error("Git returned inconsistent file and patch lists.");
  return files;
}

export function diffQuote(file: Change, side: Side, start: number, end: number) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start || end - start >= 100) return undefined;
  const rows = file.hunks.flatMap(h => h.rows.filter(r => r[side] !== null && r[side]! >= start && r[side]! <= end));
  if (rows.length !== end - start + 1) return undefined;
  return rows.map(r => r.text).join("\n");
}
