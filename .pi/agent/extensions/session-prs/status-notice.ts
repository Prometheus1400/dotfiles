import { createTranscriptNoticeRenderer } from '../quiet-transcript/api.ts';
import { prLabel, urlPattern, type PrEvent } from './events.ts';

export type PrStatusDetails = { url: string; event: PrEvent; title?: string };

const presentation = {
  merged: { status: 'merged', tone: 'success' },
  closed: { status: 'closed', tone: 'muted' },
} as const satisfies Record<PrEvent, { status: string; tone: 'success' | 'muted' }>;

/** `▸ pr · merged · owner/repo#N · title`; expanded adds the URL. */
export const renderPrStatus = createTranscriptNoticeRenderer<PrStatusDetails>('pr', ({ details }) => {
  if (!details || !urlPattern.test(details.url) || !(details.event in presentation)) return;
  return {
    ...presentation[details.event],
    fields: [prLabel(details.url), details.title],
    details: [details.url],
  };
});
