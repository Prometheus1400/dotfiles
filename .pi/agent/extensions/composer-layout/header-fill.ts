// A component that wants the composer pinned to the bottom of a short conversation ends its rows with `HEADER_FILL`.
// Each frame, that row turns into as many blank rows as the screen has to spare, shrinking to nothing as the
// transcript grows.

/** Marker row; invisible if it is ever drawn as is. */
export const HEADER_FILL = "\u2063\u2063\u2063";

/** Replace the first `HEADER_FILL` row with the blank rows that bring the frame to `screenRows`. */
export const expandFill = (lines: readonly string[], screenRows: number): readonly string[] => {
  const at = lines.indexOf(HEADER_FILL);
  if (at < 0) return lines;
  const spare = Math.max(0, screenRows - (lines.length - 1));
  return [...lines.slice(0, at), ...Array<string>(spare).fill(""), ...lines.slice(at + 1)];
};
