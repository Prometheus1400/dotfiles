import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dockFill, orderDockWidgets, spaceDockWidgets } from '../agent/extensions/quiet-tools/dock-spacing.ts';

test('the space-filling preview or its close spacer stays above compact widgets', () => {
  const fill = { [dockFill]: true } as const;
  assert.deepEqual(orderDockWidgets([{}, {}, fill, {}]), [0, 2, 1, 3]);
  assert.equal(orderDockWidgets([{}, fill, {}]), undefined);
  assert.equal(orderDockWidgets([{}, {}, {}]), undefined);
});

test('Working keeps one gap above the dock and none between content widgets or before itself', () => {
  const parts = [[''], ['Todos', '└─ Item', '', ' '], [' ', '\x1b[2m  \x1b[0m', 'Viewer', 'Footer', ''], []];
  assert.deepEqual(spaceDockWidgets(parts, true, false), [[''], ['Todos', '└─ Item'], ['Viewer', 'Footer'], []]);
  assert.deepEqual(spaceDockWidgets([['']], true, false), [['']]);
});

test('the first visible widget gets a gap even if the host spacer renders no rows', () => {
  const parts = [[], [], ['Stock']];
  assert.deepEqual(spaceDockWidgets(parts, true, false), [[''], [], ['Stock']]);
  assert.deepEqual(spaceDockWidgets(parts, false, false), [[''], [], ['Stock']]);
  assert.strictEqual(spaceDockWidgets(parts, false, true), parts);
  assert.deepEqual(spaceDockWidgets([[], []], false, false), [[], []]);
});

test('the final widget can keep its separator when Working is absent', () => {
  const parts = [[''], ['Todos', ''], []];
  assert.strictEqual(spaceDockWidgets(parts, false, false), parts);
  assert.deepEqual(spaceDockWidgets(parts, false, true), [[], ['Todos', ''], []]);
});

test('preserves internal breaks and blank-only dock spacers', () => {
  const blanks = ['', '', ''];
  const parts = [[''], ['Title', '', 'Body', ''], blanks, []];
  const compacted = spaceDockWidgets(parts, true, false);
  assert.deepEqual(compacted[1], ['Title', '', 'Body']);
  assert.strictEqual(compacted[2], blanks);
  const fill = ['', '', 'Preview'];
  assert.strictEqual(spaceDockWidgets([[''], fill, ['Todos']], true, false, [{}, { [dockFill]: true }, {}])[1], fill);
});
