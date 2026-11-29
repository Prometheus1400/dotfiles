import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compactImageLabels } from '../agent/extensions/quiet-tools/image-labels.ts';

const note = '[Image: original 1179x2556, displayed at 923x2000. Multiply coordinates by 1.28 to map to original image.]';
const tinted = (label: string) => `\x1b[38;2;255;166;87m${label}\x1b[39m`;

test('numbered chips replace the generated resize paragraph in display only', () => {
  const original = `Compare [Image 1] and [Image 2].\n\n${note}\n${note}`;
  assert.equal(compactImageLabels(original, tinted), `Compare ${tinted('[Image 1]')} and ${tinted('[Image 2]')}.`);
  assert.ok(original.endsWith(note));
});

test('unlabelled images get a compact fallback; omission warnings survive', () => {
  const omitted = '[Image omitted: could not be resized below the inline image size limit.]';
  assert.equal(compactImageLabels(`Hello\n\n${note}\n${omitted}`, tinted), `Hello\n\n${tinted('[Image]')}\n\n${omitted}`);
  assert.equal(compactImageLabels(`\n\n${note}\n${note}`, tinted), tinted('[2 images]'));
  assert.equal(compactImageLabels(`Text\n\n${omitted}`, tinted), `Text\n\n${omitted}`);
});

test('does not remove quoted snippets or similar text inside the prompt', () => {
  for (const text of [`${note}\n\nEnd`, `> ${note}`, `Hello\n\n${note}\nMore text`, 'Ordinary prompt']) {
    assert.equal(compactImageLabels(text, tinted), text);
  }
});
