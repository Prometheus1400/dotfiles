// Loaded only in subagent sessions (via `extensions:` in delegate.md). It starts Pi's built-in MCP
// extension so children reach every server through codemode, as the main session does. Kept out of
// ../extensions/, which would also load it in the parent.
//
// Servers configured as `direct` are registered as `codemode` here: the child's `tools:` allowlist
// drops direct tools it doesn't name, and naming an `mcp__*` tool there switches pi-subagents to its
// own MCP selection, which hides every other server.
import { createMcpExtension, type ExtensionAPI } from '@earendil-works/pi-coding-agent';

const mcp = createMcpExtension();

export default function childMcp(pi: ExtensionAPI) {
  const registerTool: ExtensionAPI['registerTool'] = (tool) =>
    pi.registerTool(tool.exposure === 'direct' ? { ...tool, exposure: 'codemode' } : tool);
  return mcp(
    new Proxy(pi, {
      get(target, prop) {
        if (prop === 'registerTool') return registerTool;
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
  );
}
