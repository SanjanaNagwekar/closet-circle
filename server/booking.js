const { canRent, canViewListing, loadListingForViewer } = require('./access-policy');
const { all, get, run, transaction } = require('./database');
const {
    addDays,
    calendarDateInTimeZone,
    calendarDaysInclusive,
    appTimeZone,
    fromTimestamp,
    startOfCalendarDate,
    toTimestamp,
    today,
} = require('./dates');
const { httpError } = require('./http');

// The rules for booking a rental: which dates are free, what it costs, when
// a request expires, and when a cancellation is late (policies.md, "Rentals"
// and "Cancellations and no-shows"). Who may see and act on a listing is in
// access-policy.js.

// Rentals cover at least two calendar days: one for pickup, one for drop-off.
const MIN_RENTAL_DAYS = 2;
const REQUEST_EXPIRY_HOURS = 24;
const FREE_CANCELLATION_HOURS = 48;
const HOUR_MS = 3_600_000;

function rentalLimits(listing) {
    const minDays = Math.max(MIN_RENTAL_DAYS, listing.min_rental_days || MIN_RENTAL_DAYS);
    return { minDays, maxDays: Math.max(minDays, listing.max_rental_days || minDays) };
}

// Throws a 400 unless the dates are in order, not in the past, and within
// the listing's rental length. `todayDate` is today in the app timezone.
function assertRentalDates(listing, startDate, endDate, todayDate) {
    if (startDate < todayDate) throw httpError(400, 'Rental start date cannot be in the past');
    if (endDate < startDate) throw httpError(400, 'Rental end date must be on or after the start date');
    const days = calendarDaysInclusive(startDate, endDate);
    const { minDays, maxDays } = rentalLimits(listing);
    if (days < minDays) {
        throw httpError(400, minDays === MIN_RENTAL_DAYS
            ? `Rentals are at least ${MIN_RENTAL_DAYS} days, to allow for pickup and drop-off`
            : `This item can be rented for at least ${minDays} days`);
    }
    if (days > maxDays) throw httpError(400, `This item can be rented for at most ${maxDays} days`);
}

const toCents = (amount) => Math.round((amount || 0) * 100);

// The price of a rental, worked out in cents so it adds up exactly. The
// total is what is due at pickup, including the refundable deposit.
function quoteRental(listing, startDate, endDate) {
    const days = calendarDaysInclusive(startDate, endDate);
    const rentalFee = toCents(listing.rent_price_per_day) * days;
    const cleaningFee = toCents(listing.cleaning_fee);
    const deposit = toCents(listing.deposit_amount);
    return {
        days,
        daily_rate: toCents(listing.rent_price_per_day) / 100,
        rental_fee: rentalFee / 100,
        cleaning_fee: cleaningFee / 100,
        deposit_amount: deposit / 100,
        total: (rentalFee + cleaningFee + deposit) / 100,
    };
}

function isSamePrice(amount, otherAmount) {
    return toCents(amount) === toCents(otherAmount);
}

function overlaps(range, startDate, endDate) {
    return range.start <= endDate && range.end >= startDate;
}

// Every date range when the item cannot be rented: `kind` is `rental`,
// `cleaning`, or `blackout`.
//
// An accepted rental also takes the buffer days around it. The owner needs
// them after that rental, and after any new rental that ends just before it.
// If the item is not back yet, it stays unavailable until it is.
async function unavailableRanges(db, listing, todayDate) {
    const buffer = listing.buffer_days || 0;
    const [rentals, blackouts] = await Promise.all([
        all(
            db,
            `SELECT start_date, end_date, status, completed_at
             FROM Rental_Request
             WHERE post_id = ? AND status IN ('approved', 'completed')`,
            [listing.post_id],
        ),
        all(
            db,
            `SELECT start_date, end_date FROM Owner_Blackout WHERE post_id = ?`,
            [listing.post_id],
        ),
    ]);

    const ranges = blackouts.map((blackout) => ({
        start: blackout.start_date,
        end: blackout.end_date,
        kind: 'blackout',
    }));
    for (const rental of rentals) {
        if (rental.status === 'approved') {
            const lastDay = rental.end_date < todayDate ? todayDate : rental.end_date;
            ranges.push({
                start: addDays(rental.start_date, -buffer),
                end: addDays(lastDay, buffer),
                kind: 'rental',
            });
        } else if (buffer > 0) {
            // Returned, so only the cleaning days are left. An early return
            // frees the rest of the rental.
            const returnedOn = rental.completed_at
                ? calendarDateInTimeZone(fromTimestamp(rental.completed_at), appTimeZone())
                : rental.end_date;
            const lastDay = returnedOn < rental.end_date ? returnedOn : rental.end_date;
            ranges.push({ start: addDays(lastDay, 1), end: addDays(lastDay, buffer), kind: 'cleaning' });
        }
    }
    return ranges;
}

// The first thing in the way of these dates, or undefined if they are free.
async function findConflict(db, listing, startDate, endDate, todayDate) {
    const ranges = await unavailableRanges(db, listing, todayDate);
    return ranges.find((range) => overlaps(range, startDate, endDate));
}

// What renters are told: upcoming blocked ranges with no reasons. Ranges
// that touch are merged, so bookings and blackouts cannot be told apart.
async function blockedRanges(db, listing, todayDate) {
    const upcoming = (await unavailableRanges(db, listing, todayDate))
        .filter((range) => range.end >= todayDate)
        .map(({ start, end }) => ({ start: start < todayDate ? todayDate : start, end }))
        .sort((a, b) => a.start.localeCompare(b.start));

    const merged = [];
    for (const range of upcoming) {
        const last = merged[merged.length - 1];
        if (last && range.start <= addDays(last.end, 1)) {
            if (range.end > last.end) last.end = range.end;
        } else {
            merged.push({ ...range });
        }
    }
    return merged;
}

// Everything that has to be true before `email` can ask to rent a listing on
// these dates. Returns the listing and its price, or throws an error that is
// safe to show. Sending a request and the rental assistant both use this, so
// the assistant never proposes a rental that could not be requested.
async function checkRentalRequest(db, { postId, email, startDate, endDate, now }) {
    const todayDate = today({ now });
    const listing = await loadListingForViewer(db, postId, email);
    const relation = listing?.viewer_relation;
    if (!canViewListing(listing, relation)) throw httpError(404, 'Listing not found');
    if (relation === 'owner') throw httpError(400, 'You cannot rent your own listing');
    if (!canRent(listing, relation)) throw httpError(409, 'This listing is not available for rent');

    assertRentalDates(listing, startDate, endDate, todayDate);
    if (await findConflict(db, listing, startDate, endDate, todayDate)) {
        throw httpError(409, 'Those dates are not available');
    }
    const duplicate = await get(
        db,
        `SELECT rental_id FROM Rental_Request
         WHERE post_id = ? AND renter_email = ? AND status = 'pending' AND expires_at > ?
           AND start_date <= ? AND end_date >= ?
         LIMIT 1`,
        [postId, email, toTimestamp(now), endDate, startDate],
    );
    if (duplicate) throw httpError(409, 'You already have a pending request for those dates');

    return { listing, quote: quoteRental(listing, startDate, endDate) };
}

function expiryFrom(now) {
    return new Date(now.getTime() + REQUEST_EXPIRY_HOURS * HOUR_MS);
}

// Pending requests expire when nobody has answered in time. Call this before
// reading or changing requests (a scheduled job takes over in Phase 3). Not
// for use inside a transaction.
async function expireRentalRequests(db, now) {
    const timestamp = toTimestamp(now);
    const stale = await get(
        db,
        `SELECT 1 FROM Rental_Request WHERE status = 'pending' AND expires_at <= ? LIMIT 1`,
        [timestamp],
    );
    if (!stale) return 0;
    const result = await transaction(db, () => run(
        db,
        `UPDATE Rental_Request
         SET status = 'expired', updated_at = ?
         WHERE status = 'pending' AND expires_at <= ?`,
        [timestamp, timestamp],
    ));
    return result.changes;
}

// Whether `role` ("renter" or "owner") can cancel this rental now, and what
// it means. Renters cancel an accepted rental free until 48 hours before the
// start date begins.
function cancellationTerms(rental, role, { now, todayDate }) {
    const freeUntil = new Date(
        startOfCalendarDate(rental.start_date).getTime() - FREE_CANCELLATION_HOURS * HOUR_MS,
    );
    const accepted = rental.status === 'approved' && todayDate <= rental.start_date;
    return {
        allowed: accepted || (role === 'renter' && rental.status === 'pending'),
        late: role === 'renter' && accepted && now > freeUntil,
        free_until: freeUntil.toISOString(),
    };
}

module.exports = {
    MIN_RENTAL_DAYS,
    assertRentalDates,
    blockedRanges,
    cancellationTerms,
    checkRentalRequest,
    expireRentalRequests,
    expiryFrom,
    findConflict,
    isSamePrice,
    quoteRental,
    rentalLimits,
    unavailableRanges,
};
