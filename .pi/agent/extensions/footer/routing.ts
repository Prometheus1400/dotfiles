// When a router model (e.g. the gateway's "auto") answers with a different model, the footer reads
// `Auto → Opus 5.5 (O3 H2)`: the latest routed model, plus the per-prompt mix when it is not uniform.

export type Routing = {
  readonly last: string | undefined;
  /** Requests per routed model id since the current prompt started. */
  readonly mix: ReadonlyMap<string, number>;
};

export const noRouting: Routing = { last: undefined, mix: new Map() };

/** A new prompt keeps the last routed model and restarts the mix. */
export const startPrompt = (routing: Routing): Routing => ({ last: routing.last, mix: new Map() });

/** The model a router actually picked, as reported in the Anthropic stream's message_start event. */
export const routedModelId = (data: unknown): string | undefined => {
  if (typeof data !== "object" || data === null) return undefined;
  const { type, message } = data as { type?: unknown; message?: { model?: unknown } };
  return type === "message_start" && typeof message?.model === "string" ? message.model : undefined;
};

export const recordRouted = (routing: Routing, id: string): Routing => ({
  last: id,
  mix: new Map(routing.mix).set(id, (routing.mix.get(id) ?? 0) + 1),
});

const shortName = (name: string): string => name.replace(/^Claude\s+/i, "");

/** `Auto → Opus 5.5 (O3 H2)`; `base` alone when nothing was routed. `name` resolves a routed id to a display name. */
export const routedLabel = (base: string, routing: Routing, name: (id: string) => string | undefined): string => {
  const { last, mix } = routing;
  if (last === undefined) return base;
  const display = (id: string) => shortName(name(id) ?? id);
  const counts = new Map<string, number>();
  for (const [id, n] of mix) {
    const initial = display(id).charAt(0).toUpperCase();
    counts.set(initial, (counts.get(initial) ?? 0) + n);
  }
  const breakdown = counts.size > 1 ? ` (${[...counts].map(([initial, n]) => `${initial}${n}`).join(" ")})` : "";
  return `${base.replace(/\s*\(.*\)$/, "")} → ${display(last)}${breakdown}`;
};
