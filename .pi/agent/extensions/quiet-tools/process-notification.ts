import type { MessageRenderer } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, truncateToWidth } from '@earendil-works/pi-tui';

export type ProcessNotification = {
  kind: 'success' | 'failure' | 'crash' | 'killed' | 'log_match' | 'log_match_suppressed';
  processId: string;
  processName: string;
  command: string;
  summary: string;
  status?: string;
  exitCode?: number | null;
  endReason?: string | null;
  signal?: { name: string } | null;
  logMatch?: { pattern: string; mode: string; stream: string; line: string };
  attention: string;
};

const clean = (value: string | null | undefined) => stripTerminalSequences(value ?? '')
  .replace(/\s+/g, ' ').replace(/[\x00-\x1f\x7f-\x9f]/g, '').trim();

export const renderProcessNotification: MessageRenderer<ProcessNotification> = ({ details }, options, theme) => {
  if (!details) return;
  const { kind, exitCode, signal, logMatch } = details;
  const elapsed = / after (\d+s)\.$/.exec(details.summary)?.[1];
  const result = logMatch ? `${clean(logMatch.stream)}: ${clean(logMatch.line)}`
    : kind === 'success' ? elapsed ? `finished in ${elapsed}` : 'finished'
    : kind === 'killed' ? signal ? `stopped · ${clean(signal.name)}` : 'stopped'
    : kind === 'log_match_suppressed' ? clean(details.summary)
    : exitCode == null ? 'failed' : `failed · exit ${exitCode}`;
  const tone = kind === 'failure' || kind === 'crash' ? 'error'
    : kind === 'success' ? 'success' : kind === 'killed' ? 'warning' : 'muted';
  const sep = theme.fg('borderMuted', ' · ');
  const pad = ' '.repeat(options.outputPad ?? 0);
  return {
    render: (width) => {
      const name = truncateToWidth(clean(details.processName), Math.floor(width / 3), '…');
      const rows = [[theme.fg('dim', 'process'), name && theme.fg('muted', name), theme.fg(tone, result)].filter(Boolean).join(sep)];
      if (options.expanded) {
        const fields = [
          clean(details.processId),
          clean(details.attention),
          logMatch ? `${clean(logMatch.mode)}: ${clean(logMatch.pattern)}` : clean(details.endReason),
        ].filter(Boolean);
        if (fields.length) rows.push(theme.fg('dim', fields.join(' · ')));
        if (details.command) rows.push(theme.fg('dim', clean(details.command)));
      }
      return rows.map((row) => truncateToWidth(pad + row, width, '…'));
    },
    invalidate() {},
  };
};
