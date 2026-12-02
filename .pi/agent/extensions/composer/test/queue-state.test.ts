import assert from "node:assert/strict";
import { test } from "node:test";
import { emptyQueue, reduceQueue, selectionIndex, type QueueState } from "../queue-state.ts";

const enqueue = (state: QueueState, ...texts: string[]) =>
  texts.reduce((current, text) => reduceQueue(current, { type: "enqueue", text }).state, state);

const enter = (state: QueueState) => reduceQueue(state, { type: "enter", index: state.items.length - 1 }).state;

test("settling the selected item keeps the selection on an item", () => {
  const managing = enter(enqueue(emptyQueue(), "first", "second"));
  assert.equal(selectionIndex(managing), 1);

  const settled = reduceQueue(managing, { type: "settled", aborted: false });
  assert.deepEqual(
    settled.effects.flatMap(effect => (effect.type === "send" ? [effect.text] : [])),
    ["first"],
  );
  assert.deepEqual(
    settled.state.items.map(item => item.text),
    ["second"],
  );
  assert.equal(selectionIndex(settled.state), 0);

  const gone = reduceQueue(settled.state, { type: "settled", aborted: false });
  assert.equal(selectionIndex(gone.state), -1);
  assert.doesNotThrow(() => reduceQueue(gone.state, { type: "escalate", busy: false }));
});

test("removing and escalating the last selected item clamps the selection", () => {
  let state = enter(enqueue(emptyQueue(), "keep", "drop"));
  state = reduceQueue(state, { type: "remove" }).state;
  assert.equal(selectionIndex(state), 0);

  const sent = reduceQueue(state, { type: "escalate", busy: false });
  assert.equal(selectionIndex(sent.state), -1);
  assert.deepEqual(sent.effects, [{ type: "send", text: "keep" }]);
});

test("escalating every queued item twice aborts once and sends them in order after the run settles", () => {
  const queued = enqueue(emptyQueue(), "one", "two");
  const steered = reduceQueue(queued, { type: "escalate-all", busy: true });
  assert.deepEqual(steered.effects, []);
  assert.ok(steered.state.items.every(item => item.kind === "steer"));

  const interrupted = reduceQueue(steered.state, { type: "escalate-all", busy: true });
  assert.deepEqual(interrupted.effects, [{ type: "abort" }]);
  assert.deepEqual(interrupted.state.items, []);

  const again = reduceQueue(interrupted.state, { type: "escalate-all", busy: true });
  assert.deepEqual(again.effects, []);

  const settled = reduceQueue(interrupted.state, { type: "settled", aborted: true });
  assert.deepEqual(settled.effects, [{ type: "send", text: "one\n\ntwo" }]);
  assert.deepEqual(settled.state.sendAfterSettle, []);
});
