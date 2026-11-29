import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";

const CUSTOM_TYPE = "rex-context";
const hints = {
  verified: {
    label: "Rex context · pane verified",
    content: "Running in Rex. `$REX_BLOCK` identifies this terminal pane.",
  },
  unverified: {
    label: "Rex context · pane unverified",
    content: "Rex pane unverified. `$REX_BLOCK` and implicit Rex targets are not reliable for this process.",
  },
  outside: {
    label: "Rex context · no pane",
    content: "No Rex pane is set for this process.",
  },
} as const;
type State = keyof typeof hints;

async function paneState(pi: ExtensionAPI): Promise<State> {
  const block = process.env.REX_BLOCK;
  if (!block) return "outside";
  try {
    const result = await pi.exec("rex", ["whoami", "--json"], { timeout: 1000, maxBuffer: 32 * 1024 });
    if (result.code === 0 && process.env.REX_BLOCK === block) {
      const identity = JSON.parse(result.stdout);
      if (identity?.block_id === block && typeof identity.session_id === "string" && identity.session_id) return "verified";
    }
  } catch {
    // An inherited ID alone doesn't prove the pane is still available.
  }
  return "unverified";
}

export default function (pi: ExtensionAPI) {
  const reminder = async (ctx: ExtensionContext) => {
    const state = await paneState(pi);
    const previous = ctx.sessionManager.buildSessionProjection().messages.findLast(
      message => message.role === "custom" && message.customType === CUSTOM_TYPE,
    );
    if (state === "outside" && !previous) return;
    const content = `<environment_context>\n${hints[state].content}\n</environment_context>`;
    if (previous?.content === content) return;
    return { customType: CUSTOM_TYPE, content, display: true, details: state };
  };

  pi.registerMessageRenderer<State>(CUSTOM_TYPE, ({ details }, { outputPad }, theme) => {
    if (!details || !Object.hasOwn(hints, details)) return;
    return new Text(theme.fg("dim", hints[details].label), outputPad ?? 0, 0);
  });

  pi.on("before_agent_start", async (_event, ctx) => {
    const message = await reminder(ctx);
    if (message) return { message };
  });

  pi.on("session_compact", async (_event, ctx) => {
    const message = await reminder(ctx);
    if (message) pi.sendMessage(message, { triggerTurn: false });
  });
}
