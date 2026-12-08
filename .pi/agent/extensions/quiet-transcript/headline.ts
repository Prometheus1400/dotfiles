import { stripTerminalSequences } from "@earendil-works/pi-tui";

/** A live thought split into the title the status row shows and the body the detail rows tail. */
export const splitThought = (thought: string): { readonly title: string; readonly body: string } => {
  const title = headline(thought);
  const text = stripTerminalSequences(thought).replace(/\r/g, "").trim();
  const [first = ""] = text.split("\n", 1);
  // Only a bold heading is just a title; plain prose is also what is being thought, so the rows below keep it.
  const isHeading = /^\*\*[^*]+\*\*$/.test(first.trim());
  return { title, body: title && isHeading ? text.slice(first.length).trimStart() : text };
};

/** A short, display-only label for a completed thought. */
export const headline = (thought: string): string => {
  const text = stripTerminalSequences(thought).replace(/\r/g, "").trim();
  const bold = text.match(/^\s*\*\*([^*\n]+)\*\*\s*$/m)?.[1];
  const sentence = text.match(/^[\s\S]*?(?:[.!?](?=\s|$)|\n|$)/)?.[0];
  return (bold ?? sentence ?? text).replace(/\*\*/g, "").replace(/\s+/g, " ").trim();
};
