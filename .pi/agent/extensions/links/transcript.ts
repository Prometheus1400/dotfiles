import { UserMessageComponent } from "@earendil-works/pi-coding-agent";
import { liveTheme, wrapMethod } from "../lib/patch.ts";

const osc8 = /\x1b\]8;[^;\x07\x1b]*;([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
// A run of SGR codes followed by visible text, so styles that close the link at its end are left alone.
const sgrRun = /(?:\x1b\[[0-9;:]*m)+(?=[^\x1b])/g;

/**
 * Re-applies `open` after every style change inside OSC 8 hyperlinks. Pi's user-message Markdown colors link text
 * with the message's text color inside the link color, which hides it. A hyperlink can wrap across rows.
 */
export function paintHyperlinks(lines: readonly string[], open: string): string[] {
  let inside = false;
  return lines.map(line => {
    let out = "";
    let pos = 0;
    const flush = (end: number) => {
      const chunk = line.slice(pos, end);
      out += inside ? open + chunk.replace(sgrRun, codes => codes + open) : chunk;
    };
    for (const match of line.matchAll(osc8)) {
      flush(match.index);
      out += match[0];
      pos = match.index + match[0].length;
      inside = match[1] !== "";
    }
    flush(line.length);
    return out;
  });
}

/** Keeps link color on links in sent user messages, matching assistant messages. */
export function installUserMessageLinks(): void {
  wrapMethod(
    UserMessageComponent.prototype,
    "render",
    "composer-links",
    original =>
      function (this: UserMessageComponent, width) {
        const lines = original.call(this, width);
        const theme = liveTheme();
        if (!theme || !lines.some(line => line.includes("\x1b]8;"))) return lines;
        return paintHyperlinks(lines, theme.getFgAnsi("mdLink"));
      },
  );
}
