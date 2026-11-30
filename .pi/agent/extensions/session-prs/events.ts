import { ciOutcome, clean, type Metadata } from './view.ts';

export type PrEvent = 'merged' | 'closed' | 'ci-failed' | 'changes-requested';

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

/** Events that `next` shows relative to `prev`. Terminal states always report; the rest need a known prior snapshot. */
export const detectEvents = (prev: Metadata | undefined, next: Metadata): PrEvent[] => {
  if (next.state === 'MERGED') return ['merged'];
  if (next.state === 'CLOSED') return ['closed'];
  const events: PrEvent[] = [];
  if (!prev) return events;
  if (ciOutcome(next.statusCheckRollup) === 'failed' && ciOutcome(prev.statusCheckRollup) !== 'failed') events.push('ci-failed');
  if (next.reviewDecision === 'CHANGES_REQUESTED' && prev.reviewDecision !== 'CHANGES_REQUESTED') events.push('changes-requested');
  return events;
};

export const eventMessage = (url: string, event: PrEvent): string => {
  const label = prLabel(url);
  const untrack = `Call pr({ action: "untrack", url: "${url}" }) to stop tracking it.`;
  switch (event) {
    case 'merged': return `${label} was merged. It is no longer polled. ${untrack}`;
    case 'closed': return `${label} was closed without merging. It is no longer polled. ${untrack}`;
    case 'ci-failed': return `CI failed on ${label}. Inspect the failing checks if you own this PR.`;
    case 'changes-requested': return `Changes were requested on ${label}. Review the feedback if you own this PR.`;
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
