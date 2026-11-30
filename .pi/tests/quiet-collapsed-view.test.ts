import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collapsedView, fitSummaryDetails, useGroupedView } from '../agent/extensions/quiet-transcript/collapsed-view.ts';

const measure = (text: string) => text.replace(/\x1b\[[\d;]*m/g, '').length;
const fit = (details: string[], width: number) => fitSummaryDetails(details, width, measure, ', ', (n) => `+${n}`);

test('auto groups only if the compact row would clip; explicit modes ignore width', () => {
  assert.equal(collapsedView('auto'), 'auto');
  assert.equal(collapsedView('grouped'), 'grouped');
  assert.equal(collapsedView(undefined), 'compact');
  assert.equal(collapsedView('invalid'), 'compact');
  assert.equal(useGroupedView('auto', 61, 61), false);
  assert.equal(useGroupedView('auto', 61, 60), true);
  assert.equal(useGroupedView('compact', 61, 60), false);
  assert.equal(useGroupedView('grouped', 30, 80), true);
});

test('fit whole details and count what is omitted', () => {
  const details = ['abc', 'def', 'abcdefghij'];
  assert.equal(fit(details, 20), 'abc, def, abcdefghij');
  assert.equal(fit(details, 12), 'abc, def, +1');
  assert.equal(fit(details, 7), 'abc, +2');
  assert.equal(fit(details, 2), '+3');
  assert.equal(fit(details, 1), '');
});

test('styled text uses visible width; tiny items may all fit even if a count would not', () => {
  const styled = '\x1b[32mfoo\x1b[0m';
  assert.equal(fit([styled, 'long detail'], 7), `${styled}, +1`);
  assert.equal(fit(['x', 'y'], 4), 'x, y');
  assert.equal(fit([], 40), '');
});
