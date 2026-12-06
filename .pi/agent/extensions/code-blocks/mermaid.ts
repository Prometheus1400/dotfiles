// Syntax colors for Mermaid source. Pi draws a ```mermaid block as a diagram when it fits the pane and
// leaves the source otherwise; its highlighter has no Mermaid grammar, so that source would be one color.
import type { Theme } from "@earendil-works/pi-coding-agent";

export type Role = "plain" | "comment" | "type" | "keyword" | "string" | "label" | "operator" | "number" | "punctuation";
export type Span = { readonly role: Role; readonly text: string };

const DIAGRAMS = new Set(
  [
    "graph flowchart sequenceDiagram classDiagram stateDiagram stateDiagram-v2 erDiagram journey gantt pie",
    "quadrantChart requirementDiagram gitGraph mindmap timeline zenuml sankey-beta xychart-beta block-beta",
    "packet-beta kanban architecture-beta radar-beta C4Context C4Container C4Component C4Dynamic C4Deployment",
  ]
    .join(" ")
    .split(" "),
);
const DIRECTIONS = new Set(["TB", "TD", "BT", "LR", "RL"]);
const KEYWORDS = new Set(
  [
    "subgraph end direction click call href style linkStyle classDef class cssClass",
    "participant actor as autonumber activate deactivate loop alt else opt par and critical break rect box note over of left right",
    "state fork join choice title section dateFormat axisFormat excludes includes todayMarker accTitle accDescr showData",
    "commit branch checkout merge cherry-pick",
  ]
    .join(" ")
    .split(" "),
);

type Rule = readonly [kind: Role | "word" | "shape", pattern: RegExp];

// Tried in order; longer arrows come before their prefixes (`-->>` before `-->`).
const RULES: readonly Rule[] = [
  ["comment", /%%.*/y],
  ["string", /"[^"]*"?/y],
  // ER cardinality: ||--o{, }|..|{
  ["operator", /[|}][|o](?:--|\.\.)[|o][|{]/y],
  // Edge label: A -->|text| B
  ["label", /\|[^|\n]*\|/y],
  ["operator", /<?[xo]?(?:-\.+->?|={2,}>?|-{2,}(?:>>|>|x(?!\w)|o(?!\w)|\))?|-(?:>>|>|x(?!\w)|\))|~{3})/y],
  // 30d, 2024-01-01, 10:30, 1.5
  ["number", /\d+(?:[.:]\d+|-\d+)*[a-z%]*(?!\w)/y],
  // stateDiagram-v2, cherry-pick, my-node; stops before an arrow
  ["word", /[A-Za-z_]\w*(?:-(?![-.>)])\w+)*/y],
  // Node shapes: id[text], id(text), id{text}, id((text)), id[[text]], id>text]
  ["shape", /(\[\[|\[\(|\(\(|\[\/|\[\\|[[({>])([^\])}\n]*)(\]\]|\)\]|\)\)|\/\]|\\\]|[\])}])/y],
  ["punctuation", /[:;,&]/y],
  ["plain", /\s+|./y],
];

const tokenize = (line: string, declaration: boolean): Span[] => {
  const spans: Span[] = [];
  let at = 0;
  while (at < line.length) {
    for (const [kind, pattern] of RULES) {
      pattern.lastIndex = at;
      const match = pattern.exec(line);
      if (!match?.[0]) continue;
      at += match[0].length;
      if (kind === "word") {
        const word = match[0];
        const role = (declaration && DIAGRAMS.has(word)) || DIRECTIONS.has(word) ? "type" : KEYWORDS.has(word) ? "keyword" : "plain";
        spans.push({ role, text: word });
        declaration = false;
      } else if (kind === "shape") {
        const [, open = "", text = "", close = ""] = match;
        spans.push({ role: "punctuation", text: open }, { role: "label", text }, { role: "punctuation", text: close });
      } else spans.push({ role: kind, text: match[0] });
      break;
    }
  }
  return spans.filter(span => span.text);
};

/** Spans for each row of Mermaid source. The first non-blank, non-comment row is read as the diagram declaration. */
export const tokenizeMermaid = (source: string): Span[][] => {
  let declared = false;
  return source.split("\n").map(line => {
    const trimmed = line.trim();
    const first = !declared && trimmed !== "" && !trimmed.startsWith("%%");
    if (first) declared = true;
    return tokenize(line, first);
  });
};

const COLORS = {
  plain: "mdCodeBlock",
  comment: "syntaxComment",
  type: "syntaxType",
  keyword: "syntaxKeyword",
  string: "syntaxString",
  label: "syntaxString",
  operator: "syntaxOperator",
  number: "syntaxNumber",
  punctuation: "syntaxPunctuation",
} as const satisfies Record<Role, Parameters<Theme["fg"]>[0]>;

/** Mermaid source as themed rows. */
export const highlightMermaid = (source: string, theme: Pick<Theme, "fg">): string[] =>
  tokenizeMermaid(source).map(spans => spans.map(({ role, text }) => (text.trim() ? theme.fg(COLORS[role], text) : text)).join(""));
