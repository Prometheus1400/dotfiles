import assert from "node:assert/strict";
import test from "node:test";
import { wrapMethod } from "../patch.ts";

class Box {
  readonly n: number;
  constructor(n: number) {
    this.n = n;
  }
  value(): number[] {
    return [this.n];
  }
}

test("layers compose in registration order and keep `this`", () => {
  const box = new Box(1);
  const a = wrapMethod(
    box,
    "value",
    "a",
    next =>
      function (this: Box) {
        return [...next.call(this), 10];
      },
  );
  wrapMethod(
    box,
    "value",
    "b",
    next =>
      function (this: Box) {
        return [...next.call(this), 20];
      },
  );
  assert.deepEqual(box.value(), [1, 10, 20]);
  a();
  assert.deepEqual(box.value(), [1, 20]);
});

test("re-registering an owner replaces its layer instead of stacking", () => {
  const proto = Box.prototype;
  const original = proto.value;
  const once = () =>
    wrapMethod(
      proto,
      "value",
      "reload",
      next =>
        function (this: Box) {
          return [...next.call(this), 2];
        },
    );
  once();
  const dispose = once();
  assert.deepEqual(new Box(1).value(), [1, 2]);
  dispose();
  assert.equal(proto.value, original);
});

test("a stale disposer does not remove the layer that replaced it", () => {
  const box = new Box(1);
  const stale = wrapMethod(
    box,
    "value",
    "x",
    next =>
      function (this: Box) {
        return [...next.call(this), 1];
      },
  );
  wrapMethod(
    box,
    "value",
    "x",
    next =>
      function (this: Box) {
        return [...next.call(this), 2];
      },
  );
  stale();
  assert.deepEqual(box.value(), [1, 2]);
});
