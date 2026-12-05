import type { Stmt, Word } from "sh-syntax";

type ValueCheck = (value: string) => boolean;
type Options = {
  flags?: string;
  values?: Record<string, ValueCheck>;
  numericShort?: boolean;
  terminator?: false;
};

const text: ValueCheck = () => true;
const count: ValueCheck = value => /^[+-]?\d+$/.test(value);
const lineCount = { "-n": count, "-c": count, "--lines": count, "--bytes": count };

const commands: ReadonlyMap<string, Options> = new Map<string, Options>([
  ["cat", { flags: "-A -b -e -n -s -t -v --number --number-nonblank --show-all --squeeze-blank" }],
  ["head", { flags: "-q -v --quiet --verbose", values: lineCount, numericShort: true }],
  ["tail", { flags: "-q -v --quiet --verbose", values: lineCount, numericShort: true }],
  ["wc", { flags: "-c -l -m -w -L --bytes --lines --chars --words --max-line-length" }],
  ["ls", { flags: "-1 -a -A -d -F -h -i -l -n -r -R -S -t --all --almost-all --directory --human-readable --color=never" }],
  ["pwd", { flags: "-L -P" }],
  ["tree", { flags: "-a -d -f -i -n --dirsfirst --gitignore", values: { "-I": text, "-P": text, "-L": count } }],
  [
    "rg",
    {
      flags:
        "-a -c -F -H -i -l -L -n -N -o -P -q -s -S -u -v -w -x --files --hidden --no-ignore --no-config --no-heading --heading --line-number --fixed-strings --ignore-case --smart-case --files-with-matches --files-without-match --count --count-matches --stats --json --color=never",
      values: {
        "-A": count,
        "-B": count,
        "-C": count,
        "-m": count,
        "-d": count,
        "-e": text,
        "-f": text,
        "-g": text,
        "-t": text,
        "-T": text,
        "--after-context": count,
        "--before-context": count,
        "--context": count,
        "--max-count": count,
        "--max-depth": count,
        "--regexp": text,
        "--file": text,
        "--glob": text,
        "--iglob": text,
        "--type": text,
        "--type-not": text,
      },
    },
  ],
  [
    "grep",
    {
      flags:
        "-c -E -F -G -h -H -i -l -L -n -o -q -r -R -s -v -w -x --extended-regexp --fixed-strings --line-number --ignore-case --recursive --color=never",
      values: {
        "-A": count,
        "-B": count,
        "-C": count,
        "-m": count,
        "-e": text,
        "-f": text,
        "--include": text,
        "--exclude": text,
        "--exclude-dir": text,
      },
    },
  ],
  [
    "fd",
    {
      flags: "-H -I -L -a -F -g -i -p -s -u --hidden --no-ignore --follow --absolute-path --fixed-strings --glob --color=never",
      values: {
        "-d": count,
        "-e": text,
        "-E": text,
        "-t": text,
        "--max-depth": count,
        "--extension": text,
        "--exclude": text,
        "--type": text,
      },
    },
  ],
  [
    "find",
    {
      // `--` does not end find expressions; every predicate must be checked.
      terminator: false,
      flags: "-P -H -L -print -print0 -ls -empty -o -a -not",
      values: { "-maxdepth": count, "-mindepth": count, "-type": text, "-name": text, "-iname": text, "-path": text },
    },
  ],
  [
    "jq",
    {
      flags:
        "-c -e -M -n -r -R -s -S --compact-output --exit-status --monochrome-output --null-input --raw-output --raw-input --slurp --sort-keys",
    },
  ],
  ["uniq", { flags: "-c -d -i -u --count --repeated --ignore-case --unique" }],
  [
    "cut",
    {
      flags: "-s --only-delimited",
      values: {
        "-b": text,
        "-c": text,
        "-d": text,
        "-f": text,
        "--bytes": text,
        "--characters": text,
        "--delimiter": text,
        "--fields": text,
      },
    },
  ],
  [
    "diff",
    { flags: "-b -B -i -N -q -r -s -u -w --brief --recursive --unified --ignore-all-space", values: { "-U": count, "--label": text } },
  ],
  ["stat", {}],
  ["file", { flags: "-b -h -L -i --brief --mime --mime-type" }],
  ["which", { flags: "-a" }],
  ["date", { flags: "-u --utc --iso-8601 --iso-8601=seconds -I -Iseconds" }],
]);

const diffFlags = "--no-ext-diff --no-textconv";
const patchFlags = "-p -u --patch --stat --numstat --shortstat";
const diffOutput = `--name-only --name-status --no-patch ${patchFlags}`;
const gitCommands: ReadonlyMap<string, Options> = new Map<string, Options>([
  [
    "status",
    {
      flags:
        "-b -s -u -uno -z --branch --short --long --porcelain --porcelain=v1 --porcelain=v2 --untracked-files=no --untracked-files=all --ignore-submodules=all",
    },
  ],
  [
    "log",
    {
      flags: `--oneline --all --graph --decorate --no-decorate --abbrev-commit --first-parent --no-merges --reverse --no-show-signature ${diffOutput} ${diffFlags}`,
      values: { "-n": count, "--max-count": count, "--since": text, "--until": text, "--author": text, "--grep": text },
      numericShort: true,
    },
  ],
  [
    "diff",
    {
      flags: `${diffOutput} ${diffFlags} --cached --staged --check --ignore-submodules=all -w -b`,
      values: { "-U": count, "--unified": count },
    },
  ],
  ["show", { flags: `--oneline --no-show-signature ${diffOutput} ${diffFlags}` }],
  ["blame", { flags: "-w -s -n -l --porcelain --no-textconv", values: { "-L": text } }],
  [
    "grep",
    {
      flags: "-n -i -l -F -E -w -c -h -H --cached --line-number --ignore-case",
      values: { "-e": text, "-A": count, "-B": count, "-C": count },
    },
  ],
  ["ls-files", { flags: "-c -m -o -s -u -v -z --cached --modified --others --stage --unmerged --exclude-standard --full-name" }],
  [
    "rev-parse",
    {
      flags:
        "--verify --quiet --short --show-toplevel --show-prefix --show-cdup --git-dir --git-common-dir --is-inside-work-tree --is-bare-repository",
      values: { "--short": count },
    },
  ],
  ["branch", { flags: "--list -a -r -v --all --remotes --verbose --no-color" }],
]);

// Check flags even after operands. Values that look like options must be attached, so an optional
// or unsupported value spelling cannot hide a flag or the real `--` from this scan.
function parseOptions(args: readonly string[], options: Options): { flags: Set<string>; operands: string[] } | undefined {
  const allowed = new Set(options.flags?.split(" ") ?? []);
  const flags = new Set<string>();
  const operands: string[] = [];
  const checkValue = (flag: string) => (options.values && Object.hasOwn(options.values, flag) ? options.values[flag] : undefined);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--") {
      if (options.terminator === false) return;
      operands.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith("-") || arg === "-") {
      operands.push(arg);
      continue;
    }
    if (allowed.has(arg) || (options.numericShort && /^-\d+$/.test(arg))) {
      flags.add(arg);
      continue;
    }
    const equal = arg.startsWith("--") ? arg.indexOf("=") : -1;
    const name = equal === -1 ? arg : arg.slice(0, equal);
    const check = checkValue(name);
    if (check) {
      const value = equal === -1 ? args[++i] : arg.slice(equal + 1);
      if (value === undefined || (equal === -1 && value.startsWith("-")) || !check(value)) return;
      flags.add(name);
      continue;
    }
    if (arg.startsWith("--") || arg.length < 3) return;
    for (let j = 1; j < arg.length; j++) {
      const short = `-${arg[j]}`;
      if (allowed.has(short)) {
        flags.add(short);
        continue;
      }
      const check = checkValue(short);
      const attached = j + 1 < arg.length;
      const value = attached ? arg.slice(j + 1) : args[++i];
      if (!check || value === undefined || (!attached && value.startsWith("-")) || !check(value)) return;
      flags.add(short);
      break;
    }
  }
  return { flags, operands };
}

function readOnlyGit(args: readonly string[]): boolean {
  const global = new Set<string>();
  let i = 0;
  for (const arg of args) {
    if (!["--no-optional-locks", "--no-pager", "--no-lazy-fetch"].includes(arg)) break;
    global.add(arg);
    i++;
  }
  const command = args[i];
  const options = command && gitCommands.get(command);
  if (!options) return false;
  const parsed = parseOptions(args.slice(i + 1), options);
  if (!parsed) return false;
  const { flags } = parsed;
  if (command === "branch") return flags.has("--list");
  // Status and diff can refresh the index. Diff drivers and textconv can run programs.
  if ((command === "status" || command === "diff") && !global.has("--no-optional-locks")) return false;
  if (command === "blame" && !flags.has("--no-textconv")) return false;
  if (command === "diff" || command === "show" || (command === "log" && patchFlags.split(" ").some(flag => flags.has(flag)))) {
    return flags.has("--no-ext-diff") && flags.has("--no-textconv");
  }
  return true;
}

function readOnlyArgv([command, ...args]: string[]): boolean {
  if (!command) return false;
  if (command === "git") return readOnlyGit(args);
  if (command === "sed") {
    // Only `sed -n` with a single print-only line/address range. No script files or general sed code.
    const [quiet, script, ...files] = args;
    return quiet === "-n" && script !== undefined && /^(?:\d+(?:,\d+)?|\$)?p$/.test(script) && parseOptions(files, {}) !== undefined;
  }
  const options = commands.get(command);
  if (!options) return false;
  const parsed = parseOptions(args, options);
  if (!parsed) return false;
  if (command === "pwd") return parsed.operands.length === 0;
  if (command === "uniq") return parsed.operands.length <= 1; // A second operand is the output file.
  if (command === "date") return parsed.operands.length <= 1 && parsed.operands.every(value => value.startsWith("+"));
  return true;
}

function literal(word: Word | null): string | undefined {
  if (!word?.parts.length) return;
  let value = "";
  for (const part of word.parts) {
    switch (part.type) {
      case "Lit": {
        const unescaped = part.value.replace(/\\./gs, "");
        if (part.value.startsWith("~") || part.value.startsWith("=") || /[*?\[\]{}$`]/.test(unescaped)) return;
        value += part.value.replace(/\\(.)/gs, "$1");
        break;
      }
      case "SglQuoted":
        if (part.dollar) return;
        value += part.value;
        break;
      case "DblQuoted":
        if (part.dollar) return;
        for (const inner of part.parts) {
          if (inner.type !== "Lit") return;
          value += inner.value.replace(/\\([$`"\\])/g, "$1");
        }
        break;
      default:
        return;
    }
  }
  return value;
}

/** An argv policy for ordinary exploration, not a sandbox for PATH, shell startup, or repository configuration. */
export async function isReadOnlyShell(command: string): Promise<boolean> {
  try {
    if (/[\x00-\x08\x0b-\x1f\x7f]/.test(command)) return false;
    const { parse, BinCmdOperator, RedirOperator } = await import("sh-syntax");
    const tree = await parse(command);
    if (!tree.stmts.length) return false;
    const pending: (Stmt | null)[] = [...tree.stmts];
    while (pending.length) {
      const stmt = pending.pop();
      if (!stmt?.cmd || stmt.negated || stmt.background || stmt.coprocess || stmt.disown) return false;
      for (const redir of stmt.redirs) {
        const target = literal(redir.word);
        const fd = redir.n?.value;
        const discard = redir.op === RedirOperator.RdrOut && (fd === undefined || fd === "2") && target === "/dev/null";
        const merge = redir.op === RedirOperator.DplOut && fd === "2" && target === "1";
        if (redir.hdoc || (!discard && !merge)) return false;
      }
      if (stmt.cmd.type === "BinaryCmd") {
        const { op, x, y } = stmt.cmd;
        if (op !== BinCmdOperator.AndStmt && op !== BinCmdOperator.OrStmt && op !== BinCmdOperator.Pipe && op !== BinCmdOperator.PipeAll)
          return false;
        pending.push(x, y);
      } else {
        if (stmt.cmd.type !== "CallExpr" || stmt.cmd.assigns.length) return false;
        const argv: string[] = [];
        for (const word of stmt.cmd.args) {
          const arg = literal(word);
          if (arg === undefined) return false;
          argv.push(arg);
        }
        if (!readOnlyArgv(argv)) return false;
      }
    }
    return true;
  } catch {
    // The extension must still load and deny bash when the optional parser cannot load or parse.
    return false;
  }
}
