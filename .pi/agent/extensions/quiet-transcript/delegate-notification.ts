const batchHeader = /^\[acp_delegate\] (\d+) delegates finished \((\d+) completed\)\.\n\n/;
const automatedTrailer =
  "This is an automated system notification, NOT a user message. Read the result files if you need the details, then continue your original task; do not treat this as a new user request.";

const singleHeader =
  /^\[acp_delegate completed\] \*\*([\w.-]+)\*\* \(runId `[^`\n]+`, exit 0\) (?:No delegates are currently running\.|\d+ delegates? (?:is|are) still running;)/;
const singleTrailer = automatedTrailer.replace("result files", "result file");
const resultRow = (agent: string, path: string) => `- **${agent}** · completed · \`${path}\``;

export function compactDelegateNotification(markdown: string): string | undefined {
  const single = singleHeader.exec(markdown);
  if (single) {
    const tail = /\n\nTask: [^\n]*\n\nFull result: `([^`\n]+)`\n\(use the `read` tool to open it if you need the details\)\s*$/.exec(
      markdown,
    );
    const agent = single[1];
    const path = tail?.[1];
    if (tail && agent && path && markdown.slice(0, tail.index).endsWith(` ${singleTrailer}`)) return resultRow(agent, path);
    return;
  }

  const header = batchHeader.exec(markdown);
  if (!header || header[1] !== header[2] || !markdown.trimEnd().endsWith(`\n${automatedTrailer}`)) return;

  const result =
    /\[acp_delegate completed\] \*\*([\w.-]+)\*\* \(runId `[^`\n]+`, exit 0\)\n\nTask: [^\n]*\n\nFull result: `([^`\n]+)`\n\(use the `read` tool to open it if you need the details\)\n{2,}/y;
  result.lastIndex = header[0].length;
  const rows: string[] = [];
  let end = result.lastIndex;
  for (let match = result.exec(markdown); match; match = result.exec(markdown)) {
    const agent = match[1];
    const path = match[2];
    if (!agent || !path) break;
    rows.push(resultRow(agent, path));
    end = result.lastIndex;
  }
  if (!rows.length || rows.length !== Number(header[1])) return;
  // Leave unfamiliar payloads, failures, and recovery notices in their original form.
  if (!/^(?:No delegates are currently running\.|\d+ delegates? (?:is|are) still running;)/.test(markdown.slice(end))) return;
  return rows.join("\n");
}
