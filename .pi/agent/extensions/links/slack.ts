import type { Chip } from "./types.ts";

const slackIcon = "\u{f04b1}";
const channelIdPattern = /^[CGD][A-Z0-9]{5,}$/;
const teamIdPattern = /^T[A-Z0-9]{5,}$/;
const messageIdPattern = /^(?:p\d{10,20}|\d{9,12}\.\d{1,6})$/;
const threadTimestampPattern = /^\d{9,12}\.\d{1,6}$/;
const threadIdPattern = /^(?:([CGD][A-Z0-9]{5,})-)?(?:p\d{10,20}|\d{9,12}\.\d{1,6})$/;

const isSlackHost = (hostname: string): boolean => hostname === "app.slack.com" || /^[a-z0-9-]+\.slack\.com$/.test(hostname);

const conversationKind = (channelId: string): string =>
  // Slack uses G for both group DMs and some private channels.
  channelId.startsWith("D") ? "DM" : channelId.startsWith("C") ? "Channel" : "Conversation";

/** Return a static chip for a Slack conversation or message link without reading any content. */
export const slackChip = (url: URL): Chip | undefined => {
  if (url.protocol !== "https:" || !isSlackHost(url.hostname.toLowerCase()) || url.username || url.password || url.port) return undefined;

  const path = url.pathname.split("/").slice(1);
  if (url.pathname[0] !== "/") return undefined;
  if (path.at(-1) === "") path.pop();
  if (path.some(part => !part)) return undefined;
  let channelId: string | undefined;
  let messageId: string | undefined;
  let thread = false;

  if (path[0] === "archives" && path.length === 2 && channelIdPattern.test(path[1] ?? "")) {
    channelId = path[1];
  } else if (path[0] === "client" && path.length === 3 && teamIdPattern.test(path[1] ?? "") && channelIdPattern.test(path[2] ?? "")) {
    channelId = path[2];
  } else if (path[0] === "archives" && path.length === 3 && channelIdPattern.test(path[1] ?? "") && messageIdPattern.test(path[2] ?? "")) {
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
    } else return undefined;
  }

  if (!channelId) return undefined;
  if (!messageId) return { key: `slack:${channelId}`, label: `${slackIcon} Slack · ${conversationKind(channelId)}` };
  const threadTs = url.searchParams.get("thread_ts");
  if (threadTs && threadTimestampPattern.test(threadTs)) thread = true;

  const kind = conversationKind(channelId);
  const item = thread ? "Thread" : "Message";
  return {
    key: `slack:${channelId}:${messageId}`,
    label: `${slackIcon} Slack · ${kind === "Conversation" ? item : `${kind} ${item.toLowerCase()}`}`,
  };
};
