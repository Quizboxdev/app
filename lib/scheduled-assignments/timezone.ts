export const DEFAULT_TIMEZONE = "Africa/Accra";

export type PeriodKey = "today" | "this_week" | "last_7" | "this_month" | "custom";

export interface PeriodBounds {
  start: string;
  end: string;
}

export interface CalendarDayCell {
  iso: string;
  day: number;
  inMonth: boolean;
  isToday: boolean;
}

/**
 * Returns YYYY-MM-DD in the given IANA timezone, offset by `offsetDays` from now.
 */
export function localDateIso(offsetDays = 0, timezone = DEFAULT_TIMEZONE): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone }).format(d);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: DEFAULT_TIMEZONE }).format(d);
  }
}

/**
 * Adds `days` to a YYYY-MM-DD date string in UTC-noon-safe arithmetic.
 */
export function addDaysIso(isoDate: string, days: number): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Computes inclusive [start, end] YYYY-MM-DD bounds for a named period in `timezone`.
 */
export function getPeriodBounds(
  key: PeriodKey,
  timezone = DEFAULT_TIMEZONE,
  customStart = "",
  customEnd = ""
): PeriodBounds {
  const today = localDateIso(0, timezone);
  if (key === "today") return { start: today, end: today };
  if (key === "last_7") return { start: localDateIso(-6, timezone), end: today };
  if (key === "this_month") return { start: `${today.slice(0, 8)}01`, end: today };
  if (key === "custom") {
    const start = customStart || today;
    const end = customEnd || today;
    return start <= end ? { start, end } : { start: end, end: start };
  }
  // this_week (Monday to Sunday)
  const d = new Date(`${today}T12:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  const mon = new Date(d.getTime() - (dow - 1) * 86_400_000);
  const sun = new Date(mon.getTime() + 6 * 86_400_000);
  return { start: mon.toISOString().slice(0, 10), end: sun.toISOString().slice(0, 10) };
}

/**
 * Generates a 6-week (42-cell) Monday-start calendar grid for (year, monthIndex 0..11).
 */
export function getMonthCalendarDays(
  year: number,
  monthIndex: number,
  timezone = DEFAULT_TIMEZONE
): CalendarDayCell[] {
  const today = localDateIso(0, timezone);
  const firstOfMonth = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  const dow = firstOfMonth.getUTCDay() === 0 ? 7 : firstOfMonth.getUTCDay(); // 1 (Mon) .. 7 (Sun)
  const gridStart = new Date(firstOfMonth.getTime() - (dow - 1) * 86_400_000);

  const cells: CalendarDayCell[] = [];
  for (let i = 0; i < 42; i += 1) {
    const cur = new Date(gridStart.getTime() + i * 86_400_000);
    const iso = cur.toISOString().slice(0, 10);
    cells.push({
      iso,
      day: cur.getUTCDate(),
      inMonth: cur.getUTCMonth() === monthIndex,
      isToday: iso === today,
    });
  }
  return cells;
}

export function formatMonthYear(year: number, monthIndex: number): string {
  const d = new Date(Date.UTC(year, monthIndex, 1, 12, 0, 0));
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * Returns an ordered array of YYYY-MM-DD strings covering `weeks` full weeks ending on today's week Sunday.
 */
export function getHeatmapDateRange(
  weeks = 8,
  timezone = DEFAULT_TIMEZONE
): { startDate: string; endDate: string; dates: string[] } {
  const today = localDateIso(0, timezone);
  const totalDays = Math.max(7, weeks * 7);
  const d = new Date(`${today}T12:00:00Z`);
  const dow = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
  const weekEnd = addDaysIso(today, 7 - dow);
  const startDate = addDaysIso(weekEnd, -(totalDays - 1));
  const dates: string[] = [];
  for (let i = 0; i < totalDays; i += 1) {
    dates.push(addDaysIso(startDate, i));
  }
  return { startDate, endDate: weekEnd, dates };
}
