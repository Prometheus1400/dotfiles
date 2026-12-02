import type { AgentMessage } from "@earendil-works/pi-agent-core";
import { InteractiveMode, type SettingsManager } from "@earendil-works/pi-coding-agent";
import type { Component, Container, TUI } from "@earendil-works/pi-tui";

const insertionKey = Symbol.for("kaleb.pi.native-transcript.insertion");

type ChatRenderer = {
  addMessageToChat(message: AgentMessage, options?: unknown): void;
  chatContainer: Container;
  ui: Pick<TUI, "requestRender">;
  settingsManager: SettingsManager;
  [insertionKey]?: { registrations: Map<string, Registration>; restore: () => void };
};

type Insertion = {
  readonly message: Readonly<AgentMessage>;
  readonly displayMessage: Readonly<AgentMessage>;
  readonly settings: SettingsManager;
};

type Decoration = {
  // Substitute Pi's insertion argument (including its optional editor history), not the source message.
  displayMessage?: AgentMessage;
  // Decorate the rows produced by Pi, optionally appending a companion below them.
  // refreshNativeRows invalidates these rows and redraws them if they are still mounted.
  afterInsert?: (nativeRows: readonly Component[], refreshNativeRows: () => void) => Component | void;
};

type Prepare = (insertion: Insertion) => Decoration | undefined;
type Registration = { prepare: Prepare };

// Pi has no public insertion hook for built-in messages. Store one adapter on its
// prototype because the extension loader evaluates each extension's imports separately.
export function registerTranscriptDecoration(id: string, prepare: Prepare): () => void {
  const proto = InteractiveMode.prototype as unknown as ChatRenderer;
  const original = proto.addMessageToChat;
  if (typeof original !== "function") return () => {};

  const state = (proto[insertionKey] ??= (() => {
    const registrations = new Map<string, Registration>();
    const insert: typeof original = function (this: ChatRenderer, message, options) {
      const chat = this;
      let displayMessage = message;
      const after: NonNullable<Decoration["afterInsert"]>[] = [];
      // Both phases use feature-ID order, not extension load order.
      for (const id of [...registrations.keys()].sort()) {
        let decoration: Decoration | undefined;
        try {
          decoration = registrations.get(id)?.prepare({
            message,
            displayMessage,
            get settings() {
              return chat.settingsManager;
            },
          });
        } catch {
          // A display-only decorator must not prevent Pi from adding its message.
          continue;
        }
        displayMessage = decoration?.displayMessage ?? displayMessage;
        if (decoration?.afterInsert) after.push(decoration.afterInsert);
      }

      const start = after.length ? chat.chatContainer?.children.length : undefined;
      original.call(chat, displayMessage, options);
      if (start === undefined) return;
      const nativeRows = chat.chatContainer.children.slice(start);
      const refreshNativeRows = () => {
        const mounted = nativeRows.filter(row => chat.chatContainer.children.includes(row));
        if (!mounted.length) return;
        for (const row of mounted) row.invalidate();
        chat.ui.requestRender();
      };
      for (const finish of after) {
        let companion: Component | void;
        try {
          companion = finish(nativeRows, refreshNativeRows);
        } catch {
          continue;
        }
        if (companion) chat.chatContainer.addChild(companion);
      }
    };
    proto.addMessageToChat = insert;
    return {
      registrations,
      restore() {
        if (proto.addMessageToChat === insert) proto.addMessageToChat = original;
        delete proto[insertionKey];
      },
    };
  })());

  const registration = { prepare };
  state.registrations.set(id, registration);
  return () => {
    if (state.registrations.get(id) !== registration) return;
    state.registrations.delete(id);
    if (!state.registrations.size) state.restore();
  };
}
