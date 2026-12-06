// A manually invoked skill (`/skill:name`) draws as a quiet row instead of Pi's boxed `[skill]` message.
import { SkillInvocationMessageComponent, type Theme } from "@earendil-works/pi-coding-agent";
import { Markdown, type MarkdownTheme } from "@earendil-works/pi-tui";
import { lineLabel } from "./summary.ts";
import { fit, outputRail, sep, styleOf, type Layout } from "./draw.ts";

type SkillBlock = { readonly name: string; readonly location: string; readonly content: string };

/** Header row, then the skill body on the output rail when expanded. `body` renders the content at a width. */
export const drawSkillInvocation = (
  d: Layout,
  skill: SkillBlock,
  expanded: boolean,
  body: (width: number) => readonly string[],
): string[] => {
  const { th, width, pad } = d;
  const [icon] = styleOf("skill");
  const lines = skill.content.split("\n").filter(line => line.trim()).length;
  const header = fit(
    d,
    th.fg("accent", expanded ? "▾ " : "▸ ") + th.fg("muted", `${icon} skill: ${skill.name}`) + sep(th) + th.fg("dim", lineLabel(lines)),
  );
  if (!expanded) return ["", header];
  const all = body(Math.max(1, width - pad.length - 2));
  const end = all.findLastIndex(row => row.trim()) + 1;
  const rows = all.slice(0, end);
  return ["", header, ...rows.map((row, i) => pad + outputRail(th, i === rows.length - 1) + row)];
};

type Internals = {
  expanded?: boolean;
  skillBlock?: SkillBlock;
  markdownTheme?: MarkdownTheme;
  paddingX?: number;
};

export const mountSkillInvocation = (getTheme: () => Theme | undefined): (() => void) => {
  const proto = SkillInvocationMessageComponent.prototype;
  const { render: original, handleMouse: originalMouse } = proto;
  // Both come from Box; restoring deletes the overrides rather than pinning Box's methods on the subclass.
  const ownRender = Object.hasOwn(proto, "render");
  const ownMouse = Object.hasOwn(proto, "handleMouse");
  const bodies = new WeakMap<SkillInvocationMessageComponent, { width: number; lines: readonly string[] }>();
  const render: typeof original = function (this: SkillInvocationMessageComponent, width) {
    const th = getTheme();
    const { expanded = false, skillBlock, markdownTheme, paddingX = 1 } = this as unknown as Internals;
    if (!th || !skillBlock || !markdownTheme || width < paddingX + 8) return original.call(this, width);
    const body = (bodyWidth: number) => {
      const cached = bodies.get(this);
      if (cached?.width === bodyWidth) return [...cached.lines];
      const lines = new Markdown(skillBlock.content, 0, 0, markdownTheme, { color: text => th.fg("customMessageText", text) }).render(
        bodyWidth,
      );
      bodies.set(this, { width: bodyWidth, lines });
      return [...lines];
    };
    return drawSkillInvocation({ th, width, pad: " ".repeat(paddingX) }, skillBlock, expanded, body);
  };
  // Pi's click target sits inside the box this render replaces, so toggle on any left click on the row.
  const handleMouse: typeof originalMouse = function (this: SkillInvocationMessageComponent, event) {
    if (!getTheme()) return originalMouse.call(this, event);
    if (event.type !== "click" || event.button !== "left") return undefined;
    this.setExpanded(!(this as unknown as Internals).expanded);
    return { handled: true, target: { component: this, originX: 0, originY: 0, width: event.width, height: event.height } };
  };
  const invalidate = proto.invalidate;
  const clearBody: typeof invalidate = function (this: SkillInvocationMessageComponent) {
    bodies.delete(this);
    invalidate.call(this);
  };
  proto.render = render;
  proto.handleMouse = handleMouse;
  proto.invalidate = clearBody;
  return () => {
    if (proto.render === render) {
      if (ownRender) proto.render = original;
      else Reflect.deleteProperty(proto, "render");
    }
    if (proto.handleMouse === handleMouse) {
      if (ownMouse) proto.handleMouse = originalMouse;
      else Reflect.deleteProperty(proto, "handleMouse");
    }
    if (proto.invalidate === clearBody) proto.invalidate = invalidate;
  };
};
