const resizeNote = /^\[Image: original \d+x\d+, displayed at \d+x\d+\. Multiply coordinates by \d+\.\d{2} to map to original image\.\]$/;
const diagnosticNote = /^\[Image (?:converted from [^\]\r\n]+ to [^\]\r\n]+\.|omitted: [^\]\r\n]+)\]$/;
const numberedChip = /\[Image [1-9]\d*\]/g;

export function compactImageLabels(markdown: string, color: (label: string) => string): string {
  // Pi appends generated notes in one final paragraph, separate from the prompt.
  const boundary = markdown.lastIndexOf("\n\n");
  const notes =
    boundary >= 0
      ? markdown
          .slice(boundary + 2)
          .trimEnd()
          .split("\n")
      : [];
  const generated = notes.length > 0 && notes.every(line => resizeNote.test(line) || diagnosticNote.test(line));
  const text = generated ? markdown.slice(0, boundary) : markdown;
  const hasChip = /\[Image [1-9]\d*\]/.test(text);
  const rendered = text.replace(numberedChip, color);
  if (!generated) return rendered;
  const diagnostics = notes.filter(line => !resizeNote.test(line));
  const resized = notes.length - diagnostics.length;
  const label = resized && !hasChip ? color(resized === 1 ? "[Image]" : `[${resized} images]`) : "";
  return [rendered, label, diagnostics.join("\n")].filter(Boolean).join("\n\n");
}
