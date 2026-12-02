// Background prettier formatting for codemode scripts. prettier loads on first use; a missing install leaves
// scripts unformatted.

type Formatter = (code: string, printWidth: number) => Promise<string>;

const loadFormatter = async (): Promise<Formatter | undefined> => {
  try {
    const [prettier, babel, estree] = await Promise.all([
      import("prettier/standalone"),
      import("prettier/plugins/babel"),
      import("prettier/plugins/estree"),
    ]);
    // Scripts use top-level await and return, so format them as an async function body.
    return async (code, printWidth) => {
      const out = await prettier.format(`(async () => {\n${code}\n})`, {
        parser: "babel",
        plugins: [babel, estree],
        printWidth,
        useTabs: true,
      });
      return out
        .trimEnd()
        .split("\n")
        .slice(1, -1)
        .map(line => line.replace(/^\t+/, tabs => "  ".repeat(tabs.length - 1)))
        .join("\n");
    };
  } catch {
    return undefined;
  }
};

type Cached = { readonly text: string; readonly generation: number };
const formatted = new Map<string, Cached>();
const pending = new Set<string>();
let formatter: Promise<Formatter | undefined> | undefined;
let generation = 0;

/** The formatted text for a script, once formatting has settled. */
export const formattedScript = (code: string): string | undefined => formatted.get(code)?.text;

/** Changes whenever a script's formatted text settles, so a cached frame can tell it apart. */
export const formatGeneration = (code: string): number => formatted.get(code)?.generation ?? 0;

// Formats in the background; rows pick the result up on a later frame.
export const prefetch = (code: string, printWidth = 100): void => {
  if (formatted.has(code) || pending.has(code)) return;
  pending.add(code);
  formatter ??= loadFormatter();
  void formatter
    .then(format => format?.(code, printWidth))
    .then(
      out => {
        if (out !== undefined) formatted.set(code, { text: out, generation: ++generation });
      },
      () => {},
    )
    .finally(() => pending.delete(code));
};
