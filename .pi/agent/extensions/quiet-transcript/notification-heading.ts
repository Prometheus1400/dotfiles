import { getMarkdownTheme, type MessageRenderer, type MessageRenderOptions, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, stripTerminalSequences, truncateToWidth } from "@earendil-works/pi-tui";
import { inline } from "../lib/text.ts";

export type TranscriptNotice = {
  readonly status: string;
  readonly tone?: "success" | "error" | "warning" | "muted";
  readonly fields?: readonly (string | undefined)[];
  readonly preview?: string;
  readonly details?: readonly string[];
  readonly markdown?: string;
};

export const cleanNotificationField = (value: string | null | undefined) => inline(value);

const notificationHeading = (
  kind: string,
  { status, tone = "muted", fields = [] }: TranscriptNotice,
  { expanded }: Pick<MessageRenderOptions, "expanded">,
  theme: Theme,
): string =>
  [
    theme.fg("dim", `${expanded ? "▾" : "▸"} ${cleanNotificationField(kind)}`),
    theme.fg(tone, cleanNotificationField(status)),
    ...fields
      .map(cleanNotificationField)
      .filter(Boolean)
      .map(field => theme.fg("muted", field)),
  ].join(theme.fg("dim", " · "));

const renderNotificationRows = (
  heading: string,
  details: ((width: number) => readonly string[]) | undefined,
  inset: number,
  width: number,
  theme: Theme,
): string[] => {
  const pad = " ".repeat(inset);
  const header = truncateToWidth(pad + heading, width, "…");
  const detailWidth = width - inset - 2;
  if (!details || detailWidth < 1) return [header];
  const body = details(detailWidth);
  return [
    header,
    ...body.map(
      (line, index) => pad + theme.fg("borderMuted", index === body.length - 1 ? "╰ " : "│ ") + truncateToWidth(line, detailWidth, "…"),
    ),
  ];
};

/** Render a compact transcript notice from a custom message or entry. */
export const renderTranscriptNotice = (
  kind: string,
  notice: TranscriptNotice,
  options: Pick<MessageRenderOptions, "expanded" | "outputPad">,
  theme: Theme,
) => {
  const { expanded, outputPad = 0 } = options;
  const heading = notificationHeading(kind, notice, options, theme);
  const body =
    expanded && notice.markdown?.trim()
      ? new Markdown(stripTerminalSequences(notice.markdown).replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ""), 0, 0, getMarkdownTheme())
      : undefined;
  const fields = expanded
    ? (notice.details ?? [])
        .map(cleanNotificationField)
        .filter(Boolean)
        .map(text => theme.fg("dim", text))
    : [];
  const preview = expanded ? "" : cleanNotificationField(notice.preview);
  const details = expanded
    ? (width: number) => [...fields, ...(body?.render(width) ?? [])]
    : preview
      ? () => [theme.fg("muted", preview)]
      : undefined;
  return {
    render: (width: number) => renderNotificationRows(heading, details, outputPad, width, theme),
    invalidate() {
      body?.invalidate();
    },
  };
};

/** Use with Pi's registerMessageRenderer; this affects only display. */
export const createTranscriptNoticeRenderer =
  <Details>(
    kind: string,
    describe: (message: Parameters<MessageRenderer<Details>>[0]) => TranscriptNotice | undefined,
  ): MessageRenderer<Details> =>
  (message, options, theme) => {
    const notice = describe(message);
    if (notice) return renderTranscriptNotice(kind, notice, options, theme);
  };
