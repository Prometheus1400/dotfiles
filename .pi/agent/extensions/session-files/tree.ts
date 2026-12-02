// Sidebar tree for the files a session changed. Single-child folder chains collapse into one node.
import { basename } from "node:path";
import { tildePath } from "../lib/layout.ts";
import { describeChange, type Change } from "./changes.ts";

export type TreeNode = {
  readonly id: number;
  readonly parent?: number;
  readonly last: boolean;
  readonly name: string;
  readonly path?: string;
  readonly line?: number;
  readonly label?: string;
};

type Dir = { dirs: Map<string, Dir>; files: Change[] };

export const treeNodes = (changes: readonly Change[], home: string): TreeNode[] => {
  const root: Dir = { dirs: new Map(), files: [] };
  for (const change of changes) {
    const segments = tildePath(change.path, home).split("/").slice(0, -1);
    let node = root;
    for (const segment of segments) {
      let next = node.dirs.get(segment);
      if (!next) node.dirs.set(segment, (next = { dirs: new Map(), files: [] }));
      node = next;
    }
    node.files.push(change);
  }
  const nodes: TreeNode[] = [];
  const walk = (dir: Dir, parent: number | undefined) => {
    const subdirs = [...dir.dirs].sort(([a], [b]) => a.localeCompare(b));
    const files = [...dir.files].sort((a, b) => basename(a.path).localeCompare(basename(b.path)));
    const total = subdirs.length + files.length;
    let index = 0;
    for (const [name, child] of subdirs) {
      let label = name;
      let target = child;
      while (target.files.length === 0 && target.dirs.size === 1) {
        const next = [...target.dirs][0];
        if (!next) break;
        const [nextName, nextDir] = next;
        label = `${label}/${nextName}`;
        target = nextDir;
      }
      const id = nodes.length;
      nodes.push({ id, parent, last: ++index === total, name: `${label}/` });
      walk(target, id);
    }
    for (const file of files) {
      nodes.push({
        id: nodes.length,
        parent,
        last: ++index === total,
        name: basename(file.path),
        path: file.path,
        line: file.line,
        label: describeChange(file),
      });
    }
  };
  walk(root, undefined);
  return nodes;
};
