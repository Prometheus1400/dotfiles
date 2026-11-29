import { relative } from 'node:path';
import { readBoundedFile } from './files.ts';

export type Renderer = 'image' | 'text';
export type Document = { path: string; label: string; source: string };
export const isMarkdown = (path: string) => /\.(md|markdown|mdown|mkd)$/i.test(path);
export const plain = (value: string) => value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
export const oneLine = (value: string) => plain(value).replace(/[\n\t]/g, ' ');
export const errorMessage = (error: unknown) => oneLine(error instanceof Error ? error.message : String(error));

export async function readDocument(cwd: string, path: string): Promise<Document> {
  if (!isMarkdown(path)) throw new Error('Choose a Markdown file (.md, .markdown, .mdown or .mkd)');
  const bytes = await readBoundedFile(path, 1024 * 1024, 'Markdown preview is limited to 1 MiB');
  return { path, label: relative(cwd, path) || path, source: bytes.toString('utf8') };
}
