import assert from "node:assert/strict";
import { test } from "node:test";
import { CombinedAutocompleteProvider } from "@earendil-works/pi-tui";
import { composerSettings } from "../agent/extensions/composer/config.ts";
import { registerStash } from "../agent/extensions/composer/stash.ts";
import { defaults } from "../agent/extensions/lib/settings.ts";
import review from "../agent/extensions/review/index.ts";
import stock from "../agent/extensions/stock.ts";

const commands = [];
const pi = {
  on() {},
  registerShortcut() {},
  registerEntryRenderer() {},
  registerMessageRenderer() {},
  registerCommand: (name, options) => commands.push({ name, ...options }),
};
const stash = api => registerStash(api, () => defaults(composerSettings).stash);
for (const extension of [stash, review, stock]) extension(pi);
const provider = new CombinedAutocompleteProvider(commands, process.cwd());
const suggest = line => provider.getSuggestions([line], 0, line.length, { signal: new AbortController().signal });
const values = async line => (await suggest(line))?.items.map(item => item.value) ?? [];

async function complete(line) {
  const { items, prefix } = await suggest(line);
  assert.equal(items.length, 1);
  return provider.applyCompletion([line], 0, line.length, items[0], prefix).lines[0].trimEnd();
}

test("/stock suggests supported options", async () => {
  assert.equal(await complete("/stock  OF"), "/stock off");
  assert.deepEqual(await values("/stock AAPL"), []);
});

test("/stash, /dashboard, and /review complete after extra spaces", async () => {
  assert.equal(await complete("/stash  p"), "/stash pop");
  assert.equal(await complete("/dashboard  u"), "/dashboard url");
  assert.equal(await complete("/review  st"), "/review stop");
});
