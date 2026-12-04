import assert from "node:assert/strict";
import test, { afterEach } from "node:test";
import { createCallStore } from "../call-store.ts";
import { foldsHeld, setFoldsHeld } from "../fold-hold.ts";

afterEach(() => setFoldsHeld(false));

const assistant = (ids: readonly string[], timestamp: number) => ({
  role: "assistant",
  timestamp,
  content: ids.map(id => ({ type: "toolCall", id, name: "bash" })),
});

const runWith = (ids: readonly string[]) => {
  const store = createCallStore(() => "inline-until-done");
  store.startRun();
  store.startMessage(assistant(ids, 1), false);
  store.finishAssistant(assistant(ids, 1), false);
  return store;
};

test("older inline-until-done calls fold once newer ones fill the window", () => {
  const ids = ["a", "b", "c"];
  const store = runWith(ids);
  assert.equal(store.view.isRecent("a", 2), false);
  assert.equal(store.view.isRecent("c", 2), true);
});

test("held folds keep every inline-until-done call open", () => {
  const store = runWith(["a", "b", "c"]);
  setFoldsHeld(true);
  assert.equal(foldsHeld(), true);
  assert.equal(store.view.isRecent("a", 2), true);
  setFoldsHeld(false);
  assert.equal(store.view.isRecent("a", 2), false);
});

test("a run that settles while folds are held keeps its segments live until they are released", () => {
  const store = runWith(["a"]);
  setFoldsHeld(true);
  store.settleRun();
  assert.equal(store.view.getSegment("a")?.live, true);
  setFoldsHeld(false);
  store.settleRun();
  assert.equal(store.view.getSegment("a")?.live, false);
});
