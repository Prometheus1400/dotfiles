import type { ContextProvider } from "./reminder.ts";

type DateContext = { readonly date: string; readonly timeZone: string };

const isDateContext = (value: unknown): value is DateContext =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as Record<string, unknown>).date === "string" &&
  typeof (value as Record<string, unknown>).timeZone === "string";

/** The local calendar date and timezone, read per run. */
export const dateContext: ContextProvider<DateContext> = {
  customType: "date-context",
  kind: "date",
  notice: details => (isDateContext(details) ? { status: details.date, fields: [details.timeZone] } : undefined),
  build() {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const date = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const content = [
      `Current local date: ${date}`,
      `Timezone: ${timeZone}`,
      "For the current time or time-sensitive calculations, run `date` using bash.",
    ].join("\n");
    return { content, details: { date, timeZone } };
  },
};
