import assert from "node:assert/strict";
import test from "node:test";
import { wrapMethod } from "../agent/extensions/lib/patch.ts";

class Screen {
  render(width: number): string[] {
    return [`w${width}`];
  }
}

// The shape of the TUI reference Pi hands extensions: methods re-bind to whichever renderer is current.
const tuiReference = (current: () => Screen): Screen =>
  new Proxy({} as Screen, {
    get: (_target, property) => {
      const tui = current();
      const value = Reflect.get(tui, property, tui);
      if (typeof value !== "function") return value;
      let bound = tui;
      let method = value;
      return (...args: unknown[]) => {
        const now = current();
        if (now !== bound) {
          bound = now;
          method = Reflect.get(now, property, now);
        }
        return Reflect.apply(method, bound, args);
      };
    },
    set: (_target, property, value) => Reflect.set(current(), property, value, current()),
    has: (_target, property) => Reflect.has(current(), property),
  });

test("wrapping through Pi's TUI reference patches the renderer itself, surviving a renderer swap", () => {
  let screen = new Screen();
  const tui = tuiReference(() => screen);
  const layer = (tag: string) => (next: Screen["render"]) =>
    function (this: Screen, width: number) {
      return [...next.call(this, width), tag];
    };
  wrapMethod(tui, "render", "trim", layer("trim"));
  const unfill = wrapMethod(tui, "render", "fill", layer("fill"));
  assert.deepEqual(screen.render(10), ["w10", "trim", "fill"]);

  const first = screen;
  screen = new Screen();
  unfill();
  assert.deepEqual(first.render(10), ["w10", "trim"]);
  assert.deepEqual(screen.render(10), ["w10"]);
});
