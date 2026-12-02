import type { Chip } from "./types.ts";

const slackIcon = "\u{f04b1}";
const channelIdPattern = /^[CGD][A-Z0-9]{5,}$/;
const teamIdPattern = /^T[A-Z0-9]{5,}$/;
const messageIdPattern = /^(?:p\d{10,20}|\d{9,12}\.\d{1,6})$/;
const threadTimestampPattern = /^\d{9,12}\.\d{1,6}$/;
const threadIdPattern = /^(?:([CGD][A-Z0-9]{5,})-)?(?:p\d{10,20}|\d{9,12}\.\d{1,6})$/;

const isSlackHost = (hostname: string): boolean => hostname === "app.slack.com" || /^[a-z0-9-]+\.slack\.com$/.test(hostname);

/** Return a static chip for a Slack message permalink without reading message content. */
export const slackChip = (url: URL): Chip | undefined => {
  if (url.protocol !== "https:" || !isSlackHost(url.hostname.toLowerCase()) || url.username || url.password || url.port) return undefined;

  const path = url.pathname.split("/").slice(1);
  if (url.pathname[0] !== "/") return undefined;
  if (path.at(-1) === "") path.pop();
  if (path.some(part => !part)) return undefined;
  let channelId: string | undefined;
  let messageId: string | undefined;
  let thread = false;

  if (path[0] === "archives" && path.length === 3 && channelIdPattern.test(path[1] ?? "") && messageIdPattern.test(path[2] ?? "")) {
    channelId = path[1];
    messageId = path[2];
  } else if (path[0] === "client" && path.length >= 4 && teamIdPattern.test(path[1] ?? "") && channelIdPattern.test(path[2] ?? "")) {
    channelId = path[2];
    if (path[3] === "thread" && path.length === 5 && threadIdPattern.test(path[4] ?? "")) {
      const threadId = path[4]!;
      const [, threadChannelId] = threadId.match(threadIdPattern)!;
      if (threadChannelId && threadChannelId !== channelId) return undefined;
      messageId = threadId;
      thread = true;
    } else if (path.length === 4 && messageIdPattern.test(path[3] ?? "")) {
      messageId = path[3];
    }
  }

  if (!channelId || !messageId) return undefined;
  const threadTs = url.searchParams.get("thread_ts");
  if (threadTs && threadTimestampPattern.test(threadTs)) thread = true;

  // Slack uses G for both group DMs and some private channels.
  const kind = channelId.startsWith("D") ? "DM" : channelId.startsWith("C") ? "Channel" : undefined;
  const item = thread ? "Thread" : "Message";
  return {
    key: `slack:${channelId}:${messageId}`,
    label: `${slackIcon} Slack · ${kind ? `${kind} ${item.toLowerCase()}` : item}`,
  };
};
