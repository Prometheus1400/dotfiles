export type Item = { readonly id: number; text: string; kind: "queued" | "steer" };

export type QueueState = {
  readonly items: readonly Item[];
  /** The selected item while managing the queue, kept by id so it survives removals. */
  readonly selectedId: number | undefined;
  /** Texts interrupted out of the queue, sent in order once the aborted run settles. */
  readonly sendAfterSettle: readonly string[];
};

export const emptyQueue = (): QueueState => ({ items: [], selectedId: undefined, sendAfterSettle: [] });

export type QueueAction =
  | { type: "reset" }
  | { type: "enqueue"; text: string }
  | { type: "enter"; index: number }
  | { type: "leave" }
  | { type: "move"; delta: -1 | 1 }
  | { type: "escalate"; busy: boolean }
  | { type: "escalate-all"; busy: boolean }
  | { type: "edit" }
  | { type: "remove" }
  | { type: "turn-end" }
  | { type: "settled"; aborted: boolean };

export type QueueEffect =
  { type: "send"; text: string } | { type: "steer"; text: string } | { type: "edit"; text: string } | { type: "abort" };

export type QueueTransition = { readonly state: QueueState; readonly effects: readonly QueueEffect[] };

let nextId = 0;
const item = (text: string, kind: Item["kind"]): Item => ({ id: ++nextId, text, kind });

const selectedIndex = (state: QueueState): number =>
  state.selectedId === undefined ? -1 : state.items.findIndex(({ id }) => id === state.selectedId);

/** Points the selection at `index`, clamped into the list. An empty list or a negative index leaves the queue. */
const at = (state: QueueState, index: number): QueueState => {
  if (!state.items.length || index < 0) return { ...state, selectedId: undefined };
  const clamped = Math.min(state.items.length - 1, index);
  return { ...state, selectedId: state.items[clamped]?.id };
};

const transition = (state: QueueState, effects: readonly QueueEffect[] = []): QueueTransition => ({ state, effects });

const without = (state: QueueState, id: number): readonly Item[] => state.items.filter(entry => entry.id !== id);

const escalateOne = (state: QueueState, index: number, busy: boolean): QueueTransition => {
  const current = state.items[index];
  if (!current) return transition(state);
  if (!busy) return transition(at({ ...state, items: without(state, current.id) }, index), [{ type: "send", text: current.text }]);
  if (current.kind === "queued") {
    return transition({ ...state, items: state.items.map(entry => (entry.id === current.id ? { ...entry, kind: "steer" } : entry)) });
  }
  const aborting = state.sendAfterSettle.length === 0;
  return transition(
    at({ ...state, items: without(state, current.id), sendAfterSettle: [...state.sendAfterSettle, current.text] }, index),
    aborting ? [{ type: "abort" }] : [],
  );
};

const join = (texts: readonly string[]) => texts.join("\n\n");

export function reduceQueue(state: QueueState, action: QueueAction): QueueTransition {
  switch (action.type) {
    case "reset":
      return transition(emptyQueue());
    case "enqueue":
      return transition({ ...state, items: [...state.items, item(action.text, "queued")] });
    case "enter":
      return transition(at(state, state.items.length - 1));
    case "leave":
      return transition({ ...state, selectedId: undefined });
    case "move": {
      const index = selectedIndex(state);
      if (index < 0) return transition(state);
      return transition(at(state, Math.min(state.items.length - 1, Math.max(0, index + action.delta))));
    }
    case "escalate":
      return escalateOne(state, selectedIndex(state), action.busy);
    case "escalate-all": {
      if (!state.items.length) return transition(state);
      if (!action.busy)
        return transition({ ...state, items: [], selectedId: undefined }, [
          { type: "send", text: join(state.items.map(({ text }) => text)) },
        ]);
      if (state.items.some(({ kind }) => kind === "queued")) {
        return transition({ ...state, items: state.items.map(entry => ({ ...entry, kind: "steer" })) });
      }
      const texts = state.items.map(({ text }) => text);
      return transition(
        { ...state, items: [], selectedId: undefined, sendAfterSettle: [...state.sendAfterSettle, ...texts] },
        state.sendAfterSettle.length === 0 ? [{ type: "abort" }] : [],
      );
    }
    case "edit": {
      const index = selectedIndex(state);
      const current = state.items[index];
      if (!current) return transition(state);
      return transition(at({ ...state, items: state.items.filter(({ id }) => id !== current.id), selectedId: undefined }, -1), [
        { type: "edit", text: current.text },
      ]);
    }
    case "remove": {
      const index = selectedIndex(state);
      if (index < 0) return transition(state);
      return transition(at({ ...state, items: state.items.filter((_, i) => i !== index) }, index));
    }
    case "turn-end": {
      const steers = state.items.filter(({ kind }) => kind === "steer");
      if (!steers.length) return transition(state);
      return transition(
        { ...state, items: state.items.filter(({ kind }) => kind !== "steer"), selectedId: undefined },
        steers.map(({ text }) => ({ type: "steer", text })),
      );
    }
    case "settled": {
      if (state.sendAfterSettle.length) {
        return transition({ ...state, sendAfterSettle: [] }, [{ type: "send", text: join(state.sendAfterSettle) }]);
      }
      if (action.aborted || !state.items.length) return transition(state);
      const [next, ...rest] = state.items;
      if (!next) return transition(state);
      const selected = rest.find(({ id }) => id === state.selectedId);
      return transition({ ...state, items: rest, selectedId: selected?.id }, [{ type: "send", text: next.text }]);
    }
  }
}

/** The selected row, or -1 when the queue is not being managed. Always inside the item list. */
export const selectionIndex = (state: QueueState): number => {
  const index = selectedIndex(state);
  return index >= 0 && index < state.items.length ? index : -1;
};
