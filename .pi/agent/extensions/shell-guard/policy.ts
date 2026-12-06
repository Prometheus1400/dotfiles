import { homedir } from "node:os";
import { basename, dirname, resolve, sep } from "node:path";
import { parse, walk, type Word, type WordPart } from "sh-syntax";

const unknown = "\0";
type Arg = { value: string; glob: boolean };
function argument(word: Word, cwd: string): Arg {
  let glob = false;
  const part = (p: WordPart, quoted: boolean): string => {
    switch (p.type) {
      case "Lit": {
        if (!quoted && /(?:^|[^\\])\*/.test(p.value)) glob = true;
        return p.value.replace(quoted ? /\\(["$`\\\n])/g : /\\(.)/gs, (_, c) => (c === "\n" ? "" : c));
      }
      case "DblQuoted":
        return p.parts.map(x => part(x, true)).join("");
      case "SglQuoted":
        return p.value;
      case "ParamExp":
        if (!p.exp && !p.length && !p.excl && !p.slice && !p.repl && !p.index) {
          if (p.param?.value === "HOME") return homedir();
          if (p.param?.value === "PWD") return cwd;
        }
        return unknown;
      default:
        return unknown;
    }
  };
  let value = word.parts.map(p => part(p, false)).join("");
  if (word.parts[0]?.type === "Lit" && /^~(?:\/|$)/.test(word.parts[0].value)) value = homedir() + value.slice(1);
  return { value, glob };
}

function broadTarget(arg: Arg, cwd: string, additionalProtectedDirs: readonly string[]): boolean {
  const path = resolve(cwd, arg.value);
  const home = homedir();
  const whole = (target: string) =>
    additionalProtectedDirs.some(dir => dir === target || dir.startsWith(target.endsWith(sep) ? target : target + sep)) ||
    target === cwd ||
    cwd.startsWith(target.endsWith(sep) ? target : target + sep) ||
    target === home ||
    dirname(target) === "/" ||
    target.split(sep).includes(".git") ||
    ["Desktop", "Documents", "Downloads", "Library", "Pictures", "Music", "Movies", ".ssh", ".pi", ".config"].some(
      dir => target === resolve(home, dir),
    );
  return (
    whole(path) ||
    (arg.glob && ["*", "**", ".*"].includes(basename(path)) && whole(dirname(path))) ||
    arg.value === unknown ||
    arg.value === unknown + "/*"
  );
}

// Only inspect arguments belonging to real shell calls, not comments, messages, or heredoc examples.
function inspect(argv: Arg[], cwd: string, additionalProtectedDirs: readonly string[]): string | undefined {
  const values = argv.map(a => a.value);
  let i = 0;
  while (i < values.length) {
    const cmd = basename(values[i++] ?? "");
    if (!["command", "exec", "sudo", "env"].includes(cmd)) break;
    while (i < values.length) {
      const flag = values[i];
      if (flag === undefined || !(flag.startsWith("-") || /^\w+=/.test(flag))) break;
      i++;
      if (flag === "--") break;
      if (cmd === "command" && ["-v", "-V"].includes(flag)) return;
      if ((cmd === "sudo" && ["-u", "-g", "-h", "-C"].includes(flag)) || (cmd === "env" && flag === "-u")) i++;
    }
  }
  const cmd = basename(values[i - 1] ?? "");
  const args = values.slice(i);
  const dash = args.indexOf("--");
  const opts = dash < 0 ? args : args.slice(0, dash);
  const short = (list: string[], flag: string) => list.some(a => /^-[^-]+$/.test(a) && a.slice(1).includes(flag));
  if (cmd === "rm" && (opts.includes("--recursive") || short(opts, "r") || short(opts, "R"))) {
    if (
      argv
        .slice(i)
        .some((arg, n) => ((dash >= 0 && n > dash) || !arg.value.startsWith("-")) && broadTarget(arg, cwd, additionalProtectedDirs))
    )
      return "Recursive removal of a broad or sensitive target";
  }
  if (cmd === "diskutil" && /^(?:eraseDisk|eraseVolume|partitionDisk|secureErase|zeroDisk|randomDisk|resetFusion)$/i.test(args[0] ?? ""))
    return "Erase or repartition a disk";
  const device = /^\/dev\/(?:r?disk\d|sd[a-z]|nvme\d|vd[a-z]|mmcblk\d|mapper\/)/;
  if (
    (/^mkfs(?:\.|$)/.test(cmd) && args.some(a => device.test(a))) ||
    (cmd === "dd" && args.some(a => a.startsWith("of=") && device.test(a.slice(3))))
  )
    return "Write directly to a disk device";
}

export async function danger(
  command: string,
  cwd: string,
  additionalProtectedDirs: readonly string[] = [],
  depth = 0,
): Promise<string | undefined> {
  const tree = await parse(command).catch(error => {
    if (error?.code !== "SH_SYNTAX_PARSE") throw error;
    return undefined;
  });
  if (!tree)
    return /\b(?:rm|dd|diskutil|mkfs)\b/.test(command) && /(?:-[\w-]*[rR]|--recursive|\bof=\/dev\/|\beraseDisk\b)/.test(command)
      ? "Cannot verify potentially destructive shell syntax"
      : undefined;
  let reason: string | undefined;
  const nested: string[] = [];
  walk(tree, node => {
    if (reason || node.type === "FuncDecl") return false;
    if (node.type !== "CallExpr") return;
    const args = node.args.map(w => argument(w, cwd));
    reason = inspect(args, cwd, additionalProtectedDirs);
    // A shell -c argument is code, unlike an ordinary quoted argument.
    const shell = args.findIndex(a => /^(?:ba|z|da|k)?sh$/.test(basename(a.value)));
    if (
      shell >= 0 &&
      args
        .slice(0, shell)
        .every(a => ["sudo", "command", "exec", "env"].includes(basename(a.value)) || a.value.startsWith("-") || /^\w+=/.test(a.value))
    ) {
      const c = args.findIndex((a, n) => n > shell && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(a.value));
      const script = args[c + 1]?.value;
      if (c >= 0 && script !== undefined) nested.push(script);
    }
  });
  for (const script of nested) {
    if (reason) break;
    reason = depth < 4 ? await danger(script, cwd, additionalProtectedDirs, depth + 1) : "Cannot verify deeply nested shell invocation";
  }
  return reason;
}
