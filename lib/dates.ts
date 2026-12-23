/** Calendar date (YYYY-MM-DD) in a school's own timezone, not the server's. */
export function localDateString(timezone = "Africa/Nairobi", now = new Date()) {
  const format = (timeZone: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now)
  try {
    return format(timezone)
  } catch {
    return format("Africa/Nairobi")
  }
}

/** Attendance and similar day-level records are stored at UTC midnight of the calendar date. */
export function dateOnly(value: unknown) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  // Rejects dates JavaScript would silently roll over, such as 2026-02-31.
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : date
}

export function localToday(timezone?: string, now?: Date) {
  return dateOnly(localDateString(timezone, now)) as Date
}

/** The term containing `now`; between terms, the one that most recently finished; before the first, the first. */
export function pickCurrentPeriod<T extends { startsOn: Date; endsOn: Date }>(periods: T[], now = new Date()): T | undefined {
  const ordered = [...periods].sort((a, b) => a.startsOn.getTime() - b.startsOn.getTime())
  return ordered.filter((period) => period.startsOn <= now).at(-1) ?? ordered[0]
}
