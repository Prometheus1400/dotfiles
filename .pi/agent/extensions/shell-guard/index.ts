import { resolve } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { danger } from './policy.ts';

// Keep multiline commands legible without letting terminal control codes alter the approval prompt.
const display = (s: string) => s.replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,
  c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

async function denial(command: string, cwd: string, ctx: ExtensionContext): Promise<string | undefined> {
  const reason = await danger(command, cwd);
  if (!reason) return;
  if (!ctx.hasUI) return `Shell guard: ${reason}. Interactive approval required.`;
  const choice = await ctx.ui.select(`${reason}\n${display(cwd)}\n\n${display(command)}`, ['Cancel', 'Run once'], { signal: ctx.signal, blockedKind: 'permission' });
  if (choice !== 'Run once') return `Shell guard: ${reason}. Command not approved.`;
}

export default function shellGuard(pi: ExtensionAPI) {
  pi.on('tool_call', async (event, ctx) => {
    if (event.toolName !== 'bash' && event.toolName !== 'process') return;
    const input = event.input as { command?: string; action?: string; cwd?: string };
    if (typeof input.command !== 'string' || (event.toolName === 'process' && input.action !== 'start')) return;
    const cwd = event.toolName === 'process' && input.cwd ? resolve(ctx.cwd, input.cwd) : ctx.cwd;
    const reason = await denial(input.command, cwd, ctx);
    if (reason) return { block: true, reason, terminate: true };
  });
  pi.on('user_bash', async (event, ctx) => {
    const reason = await denial(event.command, event.cwd, ctx);
    if (reason) return { result: { output: reason, exitCode: 1, cancelled: true, truncated: false } };
  });
}
