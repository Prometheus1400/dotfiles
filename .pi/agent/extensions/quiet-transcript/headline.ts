import { stripTerminalSequences } from "@earendil-works/pi-tui";

/** A short, display-only label for a completed thought. */
export const headline = (thought: string): string => {
  const text = stripTerminalSequences(thought).replace(/\r/g, "").trim();
  const bold = text.match(/^\s*\*\*([^*\n]+)\*\*\s*$/m)?.[1];
  const sentence = text.match(/^[\s\S]*?(?:[.!?](?=\s|$)|\n|$)/)?.[0];
  return (bold ?? sentence ?? text).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
};
