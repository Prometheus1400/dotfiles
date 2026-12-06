// GitHub pull request references.

export type PrRef = { readonly url: string; readonly host: string; readonly owner: string; readonly repo: string; readonly number: number };

const name = "[A-Za-z0-9_.-]+";
const urlRef = new RegExp(`^https://([A-Za-z0-9.-]+)/(${name})/(${name})/pull/([1-9][0-9]*)(?:[/?#].*)?$`);
const shortRef = new RegExp(`^(${name})/(${name})#([1-9][0-9]*)$`);

const ref = (host: string, owner: string, repo: string, number: string): PrRef => ({
  url: `https://${host}/${owner}/${repo}/pull/${number}`,
  host,
  owner,
  repo,
  number: Number(number),
});

/**
 * Parse a PR URL (any extra path, query, or fragment is dropped) or `owner/repo#N`, which means github.com.
 * `hosts: "github.com"` rejects URLs on other hosts, such as GitHub Enterprise.
 */
export function parsePr(input: string, { hosts = "any" }: { readonly hosts?: "any" | "github.com" } = {}): PrRef | undefined {
  const text = input.trim();
  const short = shortRef.exec(text);
  if (short) {
    const [, owner = "", repo = "", number = ""] = short;
    return ref("github.com", owner, repo, number);
  }
  const match = urlRef.exec(text);
  if (!match) return;
  const [, host = "", owner = "", repo = "", number = ""] = match;
  if (hosts === "github.com" && host.toLowerCase() !== "github.com") return;
  return ref(host, owner, repo, number);
}

export const prLabel = ({ owner, repo, number }: PrRef): string => `${owner}/${repo}#${number}`;

/** Same PR, comparing URLs case-insensitively as GitHub does. */
export const samePr = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
