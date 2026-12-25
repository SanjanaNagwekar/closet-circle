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

// "Sunday, January 17, 2027" for a YYYY-MM-DD date.
function longDate(date) {
    return new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' })
        .format(new Date(`${date}T00:00:00Z`));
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

// The YYYY-MM-DD date `days` after (or before, if negative) `date`.
function addDays(date, days) {
    const shifted = new Date(`${date}T00:00:00Z`);
    shifted.setUTCDate(shifted.getUTCDate() + days);
    return shifted.toISOString().slice(0, 10);
}

// The instant a calendar date begins (midnight) in the given timezone.
function startOfCalendarDate(date, timeZone = appTimeZone()) {
    const utcMidnight = Date.parse(`${date}T00:00:00Z`);
    // How far the zone's wall clock is ahead of UTC at an instant.
    const offsetAt = (instant) => {
        const parts = Object.fromEntries(
            new Intl.DateTimeFormat('en-US', {
                timeZone,
                hourCycle: 'h23',
                year: 'numeric',
                month: 'numeric',
                day: 'numeric',
                hour: 'numeric',
                minute: 'numeric',
                second: 'numeric',
            }).formatToParts(instant).map((part) => [part.type, Number(part.value)]),
        );
        const wallClock = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
        return wallClock - instant;
    };
    // The offset can differ between the guess and the answer around a
    // daylight saving change, so apply it twice.
    const guess = utcMidnight - offsetAt(utcMidnight);
    return new Date(utcMidnight - offsetAt(guess));
}

// SQLite's CURRENT_TIMESTAMP format ("2026-07-10 05:30:00", in UTC), for
// instants such as an expiry. Never use it for "today".
function toTimestamp(instant) {
    return instant.toISOString().slice(0, 19).replace('T', ' ');
}

function fromTimestamp(timestamp) {
    return new Date(`${timestamp.replace(' ', 'T')}Z`);
}

module.exports = {
    DEFAULT_APP_TIMEZONE,
    addDays,
    appTimeZone,
    calendarDateInTimeZone,
    calendarDaysInclusive,
    fromTimestamp,
    isCalendarDate,
    longDate,
    startOfCalendarDate,
    toTimestamp,
    today,
};
