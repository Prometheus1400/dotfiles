import { getMarkdownTheme, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Container, hyperlink, Markdown, Spacer, Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { pathToFileURL } from "node:url";
import { inline, multiline } from "../lib/text.ts";

type Theme = ExtensionContext["ui"]["theme"];
type Color = Parameters<Theme["fg"]>[0];
export type Pin = { title: string; path?: string; status: string; color: Color; extra?: string };

export function pinRow(pin: Pin, width = Infinity, theme?: Pick<Theme, "fg">, links = true): string {
  const paint = (color: Color, value: string) => theme?.fg(color, value) ?? value;
  const sep = paint("dim", " · ");
  const heading = paint("dim", "Plan");
  const status = paint(pin.color, pin.status);
  const minimum = heading + sep + status;
  if (width <= visibleWidth(minimum)) return truncateToWidth(minimum, width, "…");
  const hint = pin.extra ? sep + paint("muted", pin.extra) : "";
  const extra = visibleWidth(minimum + hint) <= width ? hint : "";
  const room = width - visibleWidth(minimum + extra + sep);
  const mark = pin.path && links ? " ↗" : "";
  const label = room > visibleWidth(mark) ? truncateToWidth(inline(pin.title), room - visibleWidth(mark), "…") + mark : "";
  const title = label ? paint("accent", label) : "";
  const link = pin.path && links && title ? hyperlink(title, pathToFileURL(pin.path).href) : title;
  return heading + sep + (link ? link + sep : "") + status + extra;
}

export const PLAN_DOCUMENT = "local-plan.document.v1";
export type PlanDocument = { title: string; note?: string } & ({ content: string } | { warning: string });

export function renderPlanDocument(document: PlanDocument, theme: Pick<Theme, "fg">) {
  const card = new Container();
  card.addChild(new Text(theme.fg("accent", inline(document.title)), 0, 0));
  if (document.note) card.addChild(new Text(theme.fg("muted", inline(document.note)), 0, 0));
  card.addChild(new Spacer(1));
  card.addChild(
    "content" in document
      ? new Markdown(multiline(document.content), 0, 0, getMarkdownTheme())
      : new Text(theme.fg("warning", inline(document.warning)), 0, 0),
  );
  return card;
}
