import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { publishComposerDecorator } from '../composer/api.ts';
import { decorateLinks } from './links.ts';

const underline = '\x1b[4m';
const reset = '\x1b[24m\x1b[39m';

/** Shows URLs in the composer the way the transcript shows links: link color, underlined. */
export default function composerLinks(pi: ExtensionAPI) {
  publishComposerDecorator(pi, {
    id: 'composer-links',
    order: 25,
    attach(editor, ctx) {
      const render = editor.render;
      const renderWithLinks: typeof render = (width) => {
        const lines = render.call(editor, width);
        if (!editor.getText().includes('://')) return lines;
        return decorateLinks(lines, width, ctx.ui.theme.getFgAnsi('mdLink') + underline, reset);
      };
      editor.render = renderWithLinks;
      return () => { if (editor.render === renderWithLinks) editor.render = render; };
    },
  });
}
