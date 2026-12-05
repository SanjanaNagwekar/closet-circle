// Calendar-date helpers that match server/dates.js. Rental dates are
// YYYY-MM-DD strings and "today" is the date in the app's timezone, never the
// UTC date from toISOString(), which is already tomorrow by the late
// afternoon in California.

export const APP_TIMEZONE = process.env.NEXT_PUBLIC_APP_TIMEZONE || 'America/Los_Angeles';

export function todayInAppTimeZone(now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: APP_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

// Inclusive number of days between two YYYY-MM-DD dates.
export function rentalDayCount(startDate?: string, endDate?: string): number {
  if (!startDate || !endDate || endDate < startDate) return 0;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  return Math.floor((end - start) / 86_400_000) + 1;
}

// "Jul 9, 2026" for a YYYY-MM-DD date, without shifting it across timezones.
export function formatCalendarDate(date?: string): string {
  if (!date) return '';
  return new Date(`${date}T00:00:00`).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

// The YYYY-MM-DD date `days` after (or before, if negative) `date`.
export function addDays(date: string, days: number): string {
  const shifted = new Date(`${date}T00:00:00Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
}

// Rentals cover at least two calendar days: one for pickup, one for return.
// The API enforces the same minimum (server/routes/cart.js).
export const MIN_RENTAL_DAYS = 2;
