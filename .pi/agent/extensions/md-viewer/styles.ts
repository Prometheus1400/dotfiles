export const imageStyles = ["classic", "pi", "cursor", "paper"] as const;
export type ImageStyle = (typeof imageStyles)[number];
export const styleLabels = {
  classic: "Classic",
  pi: "Match Pi",
  cursor: "Cursor Light",
  paper: "Paper",
} as const satisfies Record<ImageStyle, string>;

export const paletteTokens = {
  bg: "customMessageBg",
  surface: "toolPendingBg",
  ink: "customMessageText",
  muted: "muted",
  line: "borderMuted",
  accent: "mdLink",
  heading: "mdHeading",
  code: "mdCode",
  comment: "syntaxComment",
  string: "syntaxString",
  keyword: "syntaxKeyword",
  number: "syntaxNumber",
  type: "syntaxType",
  function: "syntaxFunction",
} as const;
export type ImagePalette = { [K in keyof typeof paletteTokens]: string };
export type ImageAppearance =
  { style: "classic"; light: boolean } | { style: "pi"; light: boolean; palette: ImagePalette } | { style: "cursor" | "paper" };

export function paletteCss(palette: ImagePalette) {
  // Emit only recognized properties and concrete hex colors.
  return Object.keys(paletteTokens)
    .map(key => {
      const color = palette[key as keyof ImagePalette];
      return /^#[0-9a-f]{6}$/i.test(color) ? `--${key}:${color};` : "";
    })
    .join("");
}
