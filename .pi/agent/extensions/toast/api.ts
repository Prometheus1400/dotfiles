/** Event channel the toast extension listens on. */
export const toastChannel = "toast:show";

/** Colors the edge and, for warning and error, the frame; the title is always the accent color. */
export type ToastTone = "info" | "success" | "warning" | "error";

export type ToastRequest =
  | string
  | {
      readonly message: string;
      /** Shown in the top border, e.g. the feature the notice belongs to. */
      readonly title?: string;
      /** A toast with the same key replaces the one on screen instead of stacking. */
      readonly key?: string;
      readonly tone?: ToastTone;
      /** How long the toast holds before fading, in milliseconds. */
      readonly durationMs?: number;
    };

export type ToastEvents = { emit(channel: string, data: unknown): void };

export const showToast = (events: ToastEvents, request: ToastRequest): void => {
  events.emit(toastChannel, request);
};
