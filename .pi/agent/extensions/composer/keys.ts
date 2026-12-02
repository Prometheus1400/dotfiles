// Who answers a key on the composer. Terminal-input listeners (queue, vim escape) run before the editor sees a key;
// editor wraps (recall) run after. `↑` on an empty composer goes to the queue while it has messages, else to recall.
import type { Composer } from "./focus.ts";

/** The composer is focused, empty, and not showing completions. */
export const idleComposer = (editor: Composer): boolean =>
  editor.focused !== false && !editor.isShowingAutocomplete?.() && editor.getText() === "";

/** What `↑` on an idle composer opens. */
export type UpTarget = "queue" | "recall" | "editor";

export const upTarget = (editor: Composer, queued: number, recall: boolean): UpTarget =>
  !idleComposer(editor) ? "editor" : queued > 0 ? "queue" : recall ? "recall" : "editor";
