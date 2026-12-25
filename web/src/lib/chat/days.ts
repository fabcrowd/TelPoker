/** The visitor's own locale and time zone unless a test pins them. */
export interface Zone {
  locale?: string;
  timeZone?: string;
}

/** The calendar day of a moment as midnight UTC of that day, so two days can be compared and stepped without clock changes. */
function calendarDay(at: number, timeZone: string | undefined): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(at);
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((p) => p.type === type)?.value);
  return Date.UTC(part("year"), part("month") - 1, part("day"));
}

const DAY_MS = 86_400_000;

/** The same for two messages of one local day. */
export const dayKey = (sentAt: string, { timeZone }: Zone = {}): number => calendarDay(Date.parse(sentAt), timeZone);

export function dayLabel(sentAt: string, now: number, { locale, timeZone }: Zone = {}): string {
  const ago = calendarDay(now, timeZone) - dayKey(sentAt, { timeZone });
  if (ago === 0) return "Today";
  if (ago === DAY_MS) return "Yesterday";
  return new Intl.DateTimeFormat(locale, { timeZone, month: "short", day: "numeric" }).format(new Date(sentAt));
}

export const fullTime = (sentAt: string, { locale, timeZone }: Zone = {}): string =>
  new Intl.DateTimeFormat(locale, { timeZone, dateStyle: "full", timeStyle: "short" }).format(new Date(sentAt));
