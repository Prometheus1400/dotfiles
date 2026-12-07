import type { ExtensionAPI, ExtensionContext, Theme } from "@earendil-works/pi-coding-agent";
import type { TUI } from "@earendil-works/pi-tui";

const collectEvent = "kaleb:footer:v1:collect";

export type FooterSection = {
  readonly id: string;
  readonly order?: number;
  mount(
    ctx: ExtensionContext,
    tui: TUI,
    theme: Theme,
  ): {
    render(width: number): string[];
    invalidate?(): void;
    dispose?(): void;
  };
};

/** Publish at extension setup. Sections render below the session row in ascending order (default 0), then by id. */
export function publishFooterSection(pi: ExtensionAPI, section: FooterSection): void {
  pi.events.on(collectEvent, collect => {
    if (typeof collect === "function") collect(section);
  });
}

export function collectFooterSections(pi: ExtensionAPI): FooterSection[] {
  const byId = new Map<string, FooterSection>();
  pi.events.emit(collectEvent, (section: FooterSection) => {
    if (!byId.has(section.id)) byId.set(section.id, section);
  });
  return [...byId.values()].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
}
