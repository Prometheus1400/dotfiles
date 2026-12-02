import { group, int, ms, oneOf, section, type Config } from "../lib/settings.ts";
import { imageStyles } from "./styles.ts";

export const settings = section(
  "mdViewer",
  group({
    mode: oneOf(["image", "text"], "image", "Renderer used when opening a Markdown file"),
    style: oneOf(imageStyles, "classic", "Image style used when rendering Markdown"),
    zoomPercent: int(100, "Image zoom percentage", { min: 60, max: 200 }),
    maxColumns: int(104, "Maximum width of the Markdown preview in terminal columns", { min: 1 }),
    watchIntervalMs: ms(350, "Interval for checking whether the Markdown file changed"),
  }),
);

export type ViewerSettings = Config<typeof settings>;
