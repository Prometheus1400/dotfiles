import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getAgentDir, type ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function delegateOnly(pi: ExtensionAPI) {
  const packages = createRequire(join(getAgentDir(), 'npm', 'package.json'));
  let policy: { dispose(): void } | undefined;
  pi.on('session_start', async (_event, ctx) => {
    const api = await import(pathToFileURL(packages.resolve('pi-subagents/capability-ceiling')).href);
    policy?.dispose();
    policy = api.registerSubagentCapabilityCeiling({
      sessionId: ctx.sessionManager.getSessionId(),
      source: 'delegate-only',
      ceiling: { allowedAgents: ['delegate'] },
    });
  });
  pi.on('session_shutdown', () => { policy?.dispose(); policy = undefined; });
}
