import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CombinedAutocompleteProvider } from '@earendil-works/pi-tui';
import md from '../agent/extensions/md-viewer/index.ts';
import stash from '../agent/extensions/prompt-stash.ts';
import review from '../agent/extensions/review/index.ts';
import stock from '../agent/extensions/stock.ts';
import stamp from '../agent/extensions/transcript-timestamps.ts';

const commands = [];
const pi = {
  on() {}, registerShortcut() {}, registerEntryRenderer() {},
  registerCommand: (name, options) => commands.push({ name, ...options }),
};
for (const extension of [md, stash, review, stock, stamp]) extension(pi);
const provider = new CombinedAutocompleteProvider(commands, process.cwd());
const suggest = line => provider.getSuggestions([line], 0, line.length, { signal: new AbortController().signal });
const values = async line => (await suggest(line))?.items.map(item => item.value) ?? [];

async function complete(line) {
  const { items, prefix } = await suggest(line);
  assert.equal(items.length, 1);
  return provider.applyCompletion([line], 0, line.length, items[0], prefix).lines[0].trimEnd();
}

test('/md suggests actions and style presets without restricting file paths', async () => {
  assert.deepEqual(await values('/md '), ['pick', 'image', 'text', 'style', 'zoom', 'close']);
  assert.deepEqual(await values('/md style '), ['style classic', 'style pi', 'style cursor', 'style paper']);
  assert.equal(await complete('/md  style  PA'), '/md style paper');
  assert.deepEqual(await values('/md notes/README.md'), []);
});

test('/stamp and /stock suggest supported options', async () => {
  assert.deepEqual(await values('/stamp '), ['timestamps on', 'timestamps off', 'latency on', 'latency off']);
  assert.equal(await complete('/stamp timestamps of'), '/stamp timestamps off');
  assert.equal(await complete('/stamp  latency of'), '/stamp latency off');
  assert.equal(await complete('/stock  OF'), '/stock off');
  assert.deepEqual(await values('/stock AAPL'), []);
});

test('/stash, /dashboard, and /review complete after extra spaces', async () => {
  assert.equal(await complete('/stash  p'), '/stash pop');
  assert.equal(await complete('/dashboard  u'), '/dashboard url');
  assert.equal(await complete('/review  st'), '/review stop');
});
