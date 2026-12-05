// Calendar-date helpers. Rental dates are stored as YYYY-MM-DD strings, and
// "today" is the date in the app's timezone, never the UTC date. In
// California, the UTC date rolls over at 4 or 5 p.m., so using
// `toISOString()` rejects same-day requests every evening.

const DEFAULT_APP_TIMEZONE = 'America/Los_Angeles';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const formatters = new Map();

function assertValidTimeZone(timeZone) {
    try {
        new Intl.DateTimeFormat('en-US', { timeZone });
    } catch {
        throw new Error(`APP_TIMEZONE is not a valid IANA timezone: ${timeZone}`);
    }
    return timeZone;
}

function appTimeZone(environment = process.env) {
    const configured = environment.APP_TIMEZONE?.trim();
    return assertValidTimeZone(configured || DEFAULT_APP_TIMEZONE);
}

function formatterFor(timeZone) {
    if (!formatters.has(timeZone)) {
        formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
        }));
    }
    return formatters.get(timeZone);
}

// The calendar date (YYYY-MM-DD) of `now` in the given timezone.
function calendarDateInTimeZone(now, timeZone) {
    const parts = Object.fromEntries(
        formatterFor(timeZone).formatToParts(now).map((part) => [part.type, part.value]),
    );
    return `${parts.year}-${parts.month}-${parts.day}`;
}

// Today's calendar date in the app's timezone.
function today({ now = new Date(), timeZone = appTimeZone() } = {}) {
    return calendarDateInTimeZone(now, timeZone);
}

// Inclusive number of calendar days from startDate to endDate
// (2026-01-03 to 2026-01-04 is 2 days).
function calendarDaysInclusive(startDate, endDate) {
    const start = Date.parse(`${startDate}T00:00:00Z`);
    const end = Date.parse(`${endDate}T00:00:00Z`);
    return Math.round((end - start) / 86_400_000) + 1;
}

// True for a real YYYY-MM-DD date (rejects 2026-02-30 and similar).
function isCalendarDate(value) {
    if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

module.exports = {
    DEFAULT_APP_TIMEZONE,
    appTimeZone,
    calendarDateInTimeZone,
    calendarDaysInclusive,
    isCalendarDate,
    today,
};
