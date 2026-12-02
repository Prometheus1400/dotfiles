import assert from "node:assert/strict";
import { test } from "node:test";
import { highlightMermaid, tokenizeMermaid, type Role } from "../mermaid.ts";

const roles = (source: string): [Role, string][][] =>
  tokenizeMermaid(source).map(spans => spans.filter(span => span.text.trim()).map(span => [span.role, span.text]));

test("a flowchart colors its declaration, direction, nodes, edges, and labels", () => {
  assert.deepEqual(roles('flowchart LR\n  A[Start] -->|yes| B("Done")\n  %% note'), [
    [
      ["type", "flowchart"],
      ["type", "LR"],
    ],
    [
      ["plain", "A"],
      ["punctuation", "["],
      ["label", "Start"],
      ["punctuation", "]"],
      ["operator", "-->"],
      ["label", "|yes|"],
      ["plain", "B"],
      ["punctuation", "("],
      ["label", '"Done"'],
      ["punctuation", ")"],
    ],
    [["comment", "%% note"]],
  ]);
});

test("sequence diagrams color keywords, arrows, and message text", () => {
  assert.deepEqual(roles("sequenceDiagram\n  participant A as Alice\n  A->>B: hi 2 end"), [
    [["type", "sequenceDiagram"]],
    [
      ["keyword", "participant"],
      ["plain", "A"],
      ["keyword", "as"],
      ["plain", "Alice"],
    ],
    [
      ["plain", "A"],
      ["operator", "->>"],
      ["plain", "B"],
      ["punctuation", ":"],
      ["plain", "hi"],
      ["number", "2"],
      ["keyword", "end"],
    ],
  ]);
});

test("hyphenated names, dates, and ER cardinality stay whole", () => {
  assert.deepEqual(roles("stateDiagram-v2\n  my-node-->other\n  CUSTOMER ||--o{ ORDER : places\n  task :a1, 2024-01-01, 30d"), [
    [["type", "stateDiagram-v2"]],
    [
      ["plain", "my-node"],
      ["operator", "-->"],
      ["plain", "other"],
    ],
    [
      ["plain", "CUSTOMER"],
      ["operator", "||--o{"],
      ["plain", "ORDER"],
      ["punctuation", ":"],
      ["plain", "places"],
    ],
    [
      ["plain", "task"],
      ["punctuation", ":"],
      ["plain", "a1"],
      ["punctuation", ","],
      ["number", "2024-01-01"],
      ["punctuation", ","],
      ["number", "30d"],
    ],
  ]);
});

test("highlighted rows keep the source text and whitespace", () => {
  const source = "graph TD\n    A --> B\n\n  C";
  const rows = highlightMermaid(source, { fg: (color, text) => `<${color}>${text}` });
  assert.equal(rows.join("\n").replace(/<[^>]+>/g, ""), source);
  assert.equal(rows[0], "<syntaxType>graph <syntaxType>TD");
});
