const compact = new Map<number, Intl.NumberFormat>();

/** `1234` → `1.2K` with up to `digits` fraction digits. */
export function compactCount(n: number, digits = 1): string {
  let format = compact.get(digits);
  if (!format) compact.set(digits, (format = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: digits })));
  return format.format(n);
}

/** Tool timing: `0.4s`, `12.3s`, `2m05s`. With `subsecond: "ms"`, under a second reads `340ms`. */
export function duration(ms: number, { subsecond = "seconds" }: { readonly subsecond?: "seconds" | "ms" } = {}): string {
  const value = Math.max(0, ms);
  if (value < 1000 && subsecond === "ms") return `${Math.round(value)}ms`;
  const s = value / 1000;
  if (s < 60) return `${s.toFixed(1)}s`;
  return `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}s`;
}

/** Wall-clock span in its two largest units: `3s`, `2m 3s`, `1h 2m`. */
export function elapsed(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours}h ${minutes % 60}m` : minutes ? `${minutes}m ${seconds % 60}s` : `${seconds}s`;
}

/** How long ago `at` was, at minute resolution: `now`, `5m`, `3h`, `2d`, each but `now` followed by `suffix`. */
export function age(at: number, now = Date.now(), { suffix = "" }: { readonly suffix?: string } = {}): string {
  const m = Math.max(0, Math.floor((now - at) / 60_000));
  if (m < 1) return "now";
  const unit = m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h` : `${Math.floor(m / 1440)}d`;
  return suffix ? `${unit} ${suffix}` : unit;
}
