import { ciOutcome, clean, type Metadata } from './view.ts';

export type PrEvent = 'merged' | 'closed';

export const urlPattern = /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*$/;
const shorthand = /^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#([1-9][0-9]*)$/;

/** Accepts a PR URL (extra path/query/fragment is dropped) or `owner/repo#N` (github.com). */
export const parsePrTarget = (input: string): string | undefined => {
  const text = input.trim();
  const short = shorthand.exec(text);
  if (short) return `https://github.com/${short[1]}/${short[2]}/pull/${short[3]}`;
  const match = /^(https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/pull\/[1-9][0-9]*)(?:[/?#].*)?$/.exec(text);
  return match && urlPattern.test(match[1]) ? match[1] : undefined;
};

export const prLabel = (url: string): string => {
  const [, owner, repo, , number] = new URL(url).pathname.split('/');
  return `${owner}/${repo}#${number}`;
};

/** The terminal state a PR has reached, if any. */
export const detectEvent = ({ state }: Metadata): PrEvent | undefined =>
  state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : undefined;

export const eventMessage = (url: string, event: PrEvent): string => {
  const label = prLabel(url);
  const untrack = `Call pr({ action: "untrack", url: "${url}" }) to stop tracking it.`;
  switch (event) {
    case 'merged': return `${label} was merged. It is no longer polled. ${untrack}`;
    case 'closed': return `${label} was closed without merging. It is no longer polled. ${untrack}`;
  }
};

export const summarize = (url: string, meta?: Metadata): string => {
  if (!meta) return `${prLabel(url)} · status unknown`;
  const state = meta.isDraft && meta.state === 'OPEN' ? 'draft' : clean(meta.state).toLowerCase();
  const ci = ciOutcome(meta.statusCheckRollup);
  const review = clean(meta.reviewDecision).toLowerCase().replace(/_/g, ' ');
  return [prLabel(url), state, ci && `CI ${ci}`, review && `review: ${review}`, clean(meta.title)]
    .filter(Boolean).join(' · ');
};
