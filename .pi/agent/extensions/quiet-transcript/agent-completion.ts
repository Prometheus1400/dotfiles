import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { CompletionDetails } from '../agents/run.ts';
import { createTranscriptNoticeRenderer } from './api.ts';

export const renderAgentCompletion = createTranscriptNoticeRenderer<CompletionDetails>('agent', ({ content, details }) => {
  if (typeof content !== 'string') return;
  const message = stripTerminalSequences(content).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  const match = /^Agent (done|failed): ([\s\S]+?)\nRun ID: ([\da-f-]{36})\n\n([\s\S]*)$/i.exec(message);
  if (!match) return;
  const [, outcome, label, id, result] = match;
  const failed = outcome === 'failed';
  return {
    status: failed ? 'failed' : 'done',
    tone: failed ? 'error' : 'success',
    fields: [typeof details?.model === 'string' ? details.model : undefined, label],
    details: [`Run ID: ${id}`],
    markdown: result,
  };
});
