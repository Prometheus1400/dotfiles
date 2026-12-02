// Non-interactive subprocesses. Git and gh never prompt, page, or take a lock they don't need, and inherited
// repository variables can't redirect a command at another checkout.
import { execFile } from "node:child_process";

export type RunOptions = {
  readonly cwd: string;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly maxBuffer?: number;
  /** Written to stdin, which is then closed. */
  readonly input?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
};

export const quietEnv = (extra: Readonly<Record<string, string | undefined>> = {}): NodeJS.ProcessEnv => ({
  ...process.env,
  GIT_DIR: undefined,
  GIT_WORK_TREE: undefined,
  GIT_INDEX_FILE: undefined,
  GIT_COMMON_DIR: undefined,
  GIT_PREFIX: undefined,
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
  GH_PROMPT_DISABLED: "1",
  GH_PAGER: "cat",
  LC_ALL: "C",
  ...extra,
});

/** Run `cmd` and resolve with its stdout. Rejects on a non-zero exit, timeout, or abort with the exec error, `stdout`, and `stderr`. */
export const run = (cmd: string, args: readonly string[], options: RunOptions): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile(
      cmd,
      args,
      {
        cwd: options.cwd,
        env: quietEnv(options.env),
        timeout: options.timeoutMs,
        maxBuffer: options.maxBuffer ?? 8 * 1024 * 1024,
        signal: options.signal,
        encoding: "utf8",
      },
      (error, stdout, stderr) => (error ? reject(Object.assign(error, { stdout, stderr })) : resolve(stdout)),
    );
    if (options.input !== undefined) child.stdin?.end(options.input);
  });

/** Run `cmd`, parse stdout as JSON, and decode it. Resolves `undefined` when the decoder rejects the shape. */
export const runJson = async <T>(cmd: string, args: readonly string[], options: RunOptions, decode: (value: unknown) => T | undefined) =>
  decode(JSON.parse(await run(cmd, args, options)) as unknown);
