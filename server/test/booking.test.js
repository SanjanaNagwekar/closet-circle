const test = require('node:test');
const { after, before, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.APP_TIMEZONE = 'America/Los_Angeles';

const {
    all,
    applyMigrations,
    closeDatabase,
    exec,
    get,
    initializeDatabase,
    openDatabase,
    run,
    transaction,
} = require('../database');
const { quoteRental } = require('../booking');
const { startOfCalendarDate } = require('../dates');
const { insertListing, makeFriends, sendRentalRequest, startTestApp } = require('./helpers');

const OWNER = 'owner@example.com';
const RENTER = 'renter@example.com';
const OTHER = 'other@example.com';
// Noon Pacific on July 1, 2026.
const START_OF_TEST = new Date('2026-07-01T19:00:00Z');

let app;
let clock;
let dataDir;
let db;

before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-booking-'));
    db = openDatabase(path.join(dataDir, 'booking.db'));
    await initializeDatabase(db);
    await run(
        db,
        `INSERT INTO User (email, first_name, last_name) VALUES
         (?, 'Olive', 'Owner'), (?, 'Ren', 'Renter'), (?, 'Ona', 'Other')`,
        [OWNER, RENTER, OTHER],
    );
    await run(db, `INSERT INTO Closet (closet_id, name) VALUES (1, 'Test closet')`);
    app = await startTestApp(db, { uploadsPath: path.join(dataDir, 'uploads'), now: () => clock });
});

test.beforeEach(() => { clock = START_OF_TEST; });

after(async () => {
    if (app) await app.close();
    if (db) await closeDatabase(db);
    fs.rmSync(dataDir, { recursive: true, force: true });
});

// A rentable listing at $8 a day.
async function newListing({ buffer = 0, min = 2, max = 14, deposit = null, cleaning = null, rent = 'public', sale = 'off' } = {}) {
    const postId = await insertListing(db, { owner: OWNER, title: 'Silk dress', rent, sale });
    await run(
        db,
        `UPDATE Post SET buffer_days = ?, min_rental_days = ?, max_rental_days = ?, deposit_amount = ?, cleaning_fee = ?
         WHERE post_id = ?`,
        [buffer, min, max, deposit, cleaning, postId],
    );
    return postId;
}

function ask(postId, startDate, endDate, as = RENTER, message) {
    return sendRentalRequest(app.request, { postId, as, startDate, endDate, message });
}

async function askOk(...parameters) {
    const response = await ask(...parameters);
    const body = await response.json();
    assert.equal(response.status, 201, body.error);
    return body.rental.rental_id;
}

async function setStatus(rentalId, status, as = OWNER) {
    const response = await app.request(`/api/profile/rentals/${rentalId}/status`, as, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
    });
    return { status: response.status, body: await response.json() };
}

async function book(postId, startDate, endDate, as) {
    const rentalId = await askOk(postId, startDate, endDate, as);
    const approved = await setStatus(rentalId, 'approved');
    assert.equal(approved.status, 200, approved.body.error);
    return rentalId;
}

async function blocked(postId, as = null) {
    const response = await app.request(`/api/listings/${postId}/availability`, as);
    assert.equal(response.status, 200);
    return (await response.json()).availability.blocked;
}

async function block(postId, startDate, endDate, as = OWNER) {
    const response = await app.request(`/api/profile/listings/${postId}/blackouts`, as, {
        method: 'POST',
        body: JSON.stringify({ startDate, endDate }),
    });
    return { status: response.status, body: await response.json() };
}

async function rejected(response, status, pattern) {
    const body = await response.json();
    assert.equal(response.status, status, body.error);
    assert.match(body.error, pattern);
}

describe('availability', () => {
    test('a pending request does not block dates; an accepted one does', async () => {
        const postId = await newListing();
        const rentalId = await askOk(postId, '2026-07-10', '2026-07-12');
        assert.deepEqual(await blocked(postId), []);
        await setStatus(rentalId, 'approved');
        assert.deepEqual(await blocked(postId), [{ start: '2026-07-10', end: '2026-07-12' }]);
        await rejected(await ask(postId, '2026-07-12', '2026-07-14', OTHER), 409, /not available/i);
        // The day after is free when there are no buffer days.
        assert.equal((await ask(postId, '2026-07-13', '2026-07-14', OTHER)).status, 201);
    });

    test('buffer days are kept free after a rental, and before the next one', async () => {
        const postId = await newListing({ buffer: 2 });
        await book(postId, '2026-07-10', '2026-07-12');
        assert.deepEqual(await blocked(postId), [{ start: '2026-07-08', end: '2026-07-14' }]);
        await rejected(await ask(postId, '2026-07-14', '2026-07-16', OTHER), 409, /not available/i);
        assert.equal((await ask(postId, '2026-07-15', '2026-07-16', OTHER)).status, 201);
        // Ending on the 8th would leave one cleaning day before the 10th.
        await rejected(await ask(postId, '2026-07-06', '2026-07-08', OTHER), 409, /not available/i);
        assert.equal((await ask(postId, '2026-07-06', '2026-07-07', OTHER)).status, 201);
    });

    test('accepting declines pending requests that fall on the buffer days', async () => {
        const postId = await newListing({ buffer: 1 });
        const first = await askOk(postId, '2026-07-10', '2026-07-12');
        const onBuffer = await askOk(postId, '2026-07-13', '2026-07-14', OTHER);
        const clear = await askOk(postId, '2026-07-20', '2026-07-21', OTHER);
        const { body } = await setStatus(first, 'approved');
        assert.equal(body.autoDeclinedCount, 1);
        const statusOf = async (id) => (await get(db, `SELECT status FROM Rental_Request WHERE rental_id = ?`, [id])).status;
        assert.equal(await statusOf(onBuffer), 'declined');
        assert.equal(await statusOf(clear), 'pending');
    });

    test('cancelling an accepted rental frees its dates', async () => {
        const postId = await newListing();
        const rentalId = await book(postId, '2026-07-10', '2026-07-12');
        await setStatus(rentalId, 'cancelled', RENTER);
        assert.deepEqual(await blocked(postId), []);
    });

    test('an early return leaves only the cleaning days, and a late one blocks until today', async () => {
        const postId = await newListing({ buffer: 1 });
        const rentalId = await book(postId, '2026-07-02', '2026-07-08');
        clock = new Date('2026-07-10T19:00:00Z');
        assert.deepEqual(await blocked(postId), [{ start: '2026-07-10', end: '2026-07-11' }], 'two days late');

        clock = new Date('2026-07-04T19:00:00Z');
        assert.equal((await setStatus(rentalId, 'completed')).status, 200);
        assert.deepEqual(await blocked(postId), [{ start: '2026-07-05', end: '2026-07-05' }]);
    });

    test('touching ranges are merged and nothing says who booked or why', async () => {
        const postId = await newListing();
        await book(postId, '2026-07-10', '2026-07-12');
        assert.equal((await block(postId, '2026-07-13', '2026-07-15')).status, 201);
        const response = await app.request(`/api/listings/${postId}/availability`, OTHER);
        const text = await response.text();
        assert.deepEqual(JSON.parse(text).availability.blocked, [{ start: '2026-07-10', end: '2026-07-15' }]);
        assert.doesNotMatch(text, /\bRen\b|renter|blackout|booked|@/);
    });

    test('follows the visibility rules', async () => {
        const friendsOnly = await newListing({ rent: 'friends', sale: 'public' });
        assert.equal((await app.request(`/api/listings/${friendsOnly}/availability`, OTHER)).status, 404);
        assert.equal((await app.request(`/api/listings/${friendsOnly}/availability`, null)).status, 404);
        await makeFriends(db, OWNER, OTHER);
        assert.equal((await app.request(`/api/listings/${friendsOnly}/availability`, OTHER)).status, 200);
        await run(db, `DELETE FROM Friend_Request`);
        assert.equal((await app.request('/api/listings/999999/availability', OTHER)).status, 404);
    });

    test('a sold listing has no availability', async () => {
        const postId = await newListing({ sale: 'public' });
        await block(postId, '2026-07-10', '2026-07-12');
        await app.request('/api/profile/cart/items', OTHER, { method: 'POST', body: JSON.stringify({ postId }) });
        assert.equal((await app.request('/api/profile/cart/checkout', OTHER, { method: 'POST' })).status, 200);
        assert.equal((await app.request(`/api/listings/${postId}/availability`, RENTER)).status, 404);
        assert.deepEqual(await blocked(postId, OWNER), []);
    });
});

describe('owner calendar', () => {
    test('an owner can block off dates, list them, and unblock them', async () => {
        const postId = await newListing();
        const created = await block(postId, '2026-07-10', '2026-07-12');
        assert.equal(created.status, 201);
        assert.deepEqual(await blocked(postId), [{ start: '2026-07-10', end: '2026-07-12' }]);
        await rejected(await ask(postId, '2026-07-11', '2026-07-13'), 409, /not available/i);

        const listed = await (await app.request(`/api/profile/listings/${postId}/blackouts`, OWNER)).json();
        assert.equal(listed.blackouts.length, 1);
        const { blackout_id: blackoutId } = listed.blackouts[0];
        const removed = await app.request(`/api/profile/listings/${postId}/blackouts/${blackoutId}`, OWNER, { method: 'DELETE' });
        assert.equal(removed.status, 204);
        assert.deepEqual(await blocked(postId), []);
        assert.equal((await ask(postId, '2026-07-11', '2026-07-13')).status, 201);
    });

    test('only the owner can see or change the calendar', async () => {
        const postId = await newListing();
        const { body } = await block(postId, '2026-07-10', '2026-07-12');
        const url = `/api/profile/listings/${postId}`;
        assert.equal((await block(postId, '2026-07-20', '2026-07-21', RENTER)).status, 404);
        assert.equal((await app.request(`${url}/calendar`, RENTER)).status, 404);
        assert.equal((await app.request(`${url}/blackouts`, RENTER)).status, 404);
        assert.equal((await app.request(`${url}/blackouts/${body.blackout.blackout_id}`, RENTER, { method: 'DELETE' })).status, 404);
        assert.equal((await app.request(`${url}/calendar`, null)).status, 401);

        // A blackout can only be removed through its own listing.
        const otherPost = await newListing();
        const wrongListing = await app.request(
            `/api/profile/listings/${otherPost}/blackouts/${body.blackout.blackout_id}`, OWNER, { method: 'DELETE' },
        );
        assert.equal(wrongListing.status, 404);
    });

    test('accepted rentals and blocked dates cannot be blocked over', async () => {
        const postId = await newListing();
        await book(postId, '2026-07-10', '2026-07-12');
        assert.match((await block(postId, '2026-07-12', '2026-07-14')).body.error, /accepted rental/i);
        assert.equal((await block(postId, '2026-07-20', '2026-07-22')).status, 201);
        assert.match((await block(postId, '2026-07-22', '2026-07-23')).body.error, /already blocked/i);
        assert.equal((await block(postId, '2026-06-30', '2026-07-02')).status, 400);
        assert.equal((await block(postId, '2026-07-30', '2026-07-29')).status, 400);
    });

    test('a pending request on blocked dates waits, but cannot be accepted', async () => {
        const postId = await newListing();
        const rentalId = await askOk(postId, '2026-07-10', '2026-07-12');
        const { body } = await block(postId, '2026-07-11', '2026-07-11');
        assert.equal(body.pendingRequestCount, 1);
        const approve = await setStatus(rentalId, 'approved');
        assert.equal(approve.status, 409);
        assert.match(approve.body.error, /blocked off/i);
        assert.equal((await setStatus(rentalId, 'declined')).status, 200);
    });

    test('the calendar lists bookings and requests by name, not email', async () => {
        const postId = await newListing({ buffer: 1 });
        await book(postId, '2026-07-10', '2026-07-12');
        await askOk(postId, '2026-07-20', '2026-07-21', OTHER);
        await block(postId, '2026-08-01', '2026-08-02');
        const text = await (await app.request(`/api/profile/listings/${postId}/calendar`, OWNER)).text();
        const { calendar } = JSON.parse(text);
        assert.deepEqual(
            calendar.bookings.map((booking) => [booking.renter_first_name, booking.status]),
            [['Ren', 'approved'], ['Ona', 'pending']],
        );
        assert.equal(calendar.blackouts.length, 1);
        assert.equal(calendar.listing.buffer_days, 1);
        assert.equal(text.includes('@'), false);
    });
});

describe('asking to rent', () => {
    test('minimum and maximum lengths, past dates, and bad input are rejected', async () => {
        const postId = await newListing({ min: 3, max: 5 });
        await rejected(await ask(postId, '2026-07-10', '2026-07-11'), 400, /at least 3 days/i);
        await rejected(await ask(postId, '2026-07-10', '2026-07-15'), 400, /at most 5 days/i);
        assert.equal((await ask(postId, '2026-07-10', '2026-07-12')).status, 201);
        assert.equal((await ask(postId, '2026-07-20', '2026-07-24')).status, 201);
        await rejected(await ask(postId, '2026-06-30', '2026-07-02'), 400, /past/i);
        await rejected(await ask(postId, '2026-07-12', '2026-07-10'), 400, /on or after/i);
        await rejected(await ask(postId, '2026-02-30', '2026-03-03'), 400, /valid rental dates/i);
        await rejected(await ask(postId, '2026-08-10', '2026-08-12', RENTER, 'x'.repeat(501)), 400, /500 characters/i);
        // Every rental is at least two days, whatever the listing says.
        const short = await newListing();
        await rejected(await ask(short, '2026-07-10', '2026-07-10'), 400, /at least 2 days/i);
    });

    test('the agreed price and message are recorded', async () => {
        const postId = await newListing({ deposit: 20, cleaning: 4.5 });
        const response = await ask(postId, '2026-07-10', '2026-07-12', RENTER, '  For a wedding  ');
        const { rental } = await response.json();
        assert.deepEqual(
            [rental.rental_days, rental.daily_rate, rental.cleaning_fee, rental.deposit_amount, rental.total_amount],
            [3, 8, 4.5, 20, 48.5],
        );
        assert.equal(rental.message, 'For a wedding');
        assert.equal(rental.status, 'pending');
        assert.equal(rental.expires_at, '2026-07-02T19:00:00.000Z');
        assert.equal(JSON.stringify(rental).includes('@'), false);

        // A later price change does not touch the agreed price.
        await run(db, `UPDATE Post SET rent_price_per_day = 80 WHERE post_id = ?`, [postId]);
        const { body } = await setStatus(rental.rental_id, 'approved');
        assert.equal(body.rental.total_amount, 48.5);
    });

    test('a price that does not match the server\'s own is rejected', async () => {
        const postId = await newListing({ deposit: 20, cleaning: 4.5 });
        const send = (total) => app.request(`/api/listings/${postId}/rental-requests`, RENTER, {
            method: 'POST',
            body: JSON.stringify({ startDate: '2026-07-10', endDate: '2026-07-12', total }),
        });
        for (const wrong of [0, 24, 48.49, 1000]) {
            const response = await send(wrong);
            assert.equal(response.status, 409, String(wrong));
            const body = await response.json();
            assert.match(body.error, /price .* changed/i);
            assert.equal(body.quote.total, 48.5);
        }
        assert.equal((await send(undefined)).status, 400);
        assert.equal((await get(db, `SELECT COUNT(*) AS count FROM Rental_Request WHERE post_id = ?`, [postId])).count, 0);
        assert.equal((await send(48.5)).status, 201);
    });

    test('prices add up to the cent', () => {
        const quote = quoteRental({ rent_price_per_day: 19.99, cleaning_fee: 0.1, deposit_amount: 0.2 }, '2026-07-01', '2026-07-07');
        assert.equal(quote.rental_fee, 139.93);
        assert.equal(quote.total, 140.23);
    });

    test('the same renter cannot ask twice for the same dates', async () => {
        const postId = await newListing();
        await askOk(postId, '2026-07-10', '2026-07-12');
        await rejected(await ask(postId, '2026-07-12', '2026-07-14'), 409, /already have a pending request/i);
        assert.equal((await ask(postId, '2026-07-13', '2026-07-14')).status, 201);
    });

    test('someone without a profile is asked to finish it', async () => {
        const postId = await newListing();
        await rejected(await ask(postId, '2026-07-10', '2026-07-12', 'new@example.com'), 409, /complete your profile/i);
    });
});

describe('two renters at the same time', () => {
    test('both can ask for the same dates at once', async () => {
        const postId = await newListing();
        const responses = await Promise.all([
            ask(postId, '2026-07-10', '2026-07-12', RENTER),
            ask(postId, '2026-07-10', '2026-07-12', OTHER),
        ]);
        assert.deepEqual(responses.map((response) => response.status), [201, 201]);
    });

    test('only one can be accepted, even when both are accepted at once', async () => {
        const postId = await newListing();
        const ids = [
            await askOk(postId, '2026-07-10', '2026-07-12', RENTER),
            await askOk(postId, '2026-07-12', '2026-07-14', OTHER),
        ];
        const results = await Promise.all(ids.map((id) => setStatus(id, 'approved')));
        assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
        const rows = await all(db, `SELECT status FROM Rental_Request WHERE post_id = ? ORDER BY status`, [postId]);
        assert.deepEqual(rows.map((row) => row.status), ['approved', 'declined']);
    });

    test('a double-clicked request is only sent once', async () => {
        const postId = await newListing();
        const responses = await Promise.all([1, 2, 3].map(() => ask(postId, '2026-07-10', '2026-07-12')));
        assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409, 409]);
    });

    test('transactions run one at a time, and a failed one does not stop the next', async () => {
        const order = [];
        const work = (label, fails) => transaction(db, async () => {
            order.push(`${label} start`);
            await get(db, 'SELECT 1');
            order.push(`${label} end`);
            if (fails) throw new Error(label);
        });
        const results = await Promise.allSettled([work('a'), work('b', true), work('c')]);
        assert.deepEqual(results.map((result) => result.status), ['fulfilled', 'rejected', 'fulfilled']);
        assert.deepEqual(order, ['a start', 'a end', 'b start', 'b end', 'c start', 'c end']);
    });
});

describe('expiry', () => {
    const HOUR = 3_600_000;

    test('a request expires 24 hours after it was sent', async () => {
        const postId = await newListing();
        const rentalId = await askOk(postId, '2026-07-10', '2026-07-12');
        const statusFor = async (path, as) => {
            const { rentals } = await (await app.request(path, as)).json();
            return rentals.find((rental) => rental.rental_id === rentalId).status;
        };

        clock = new Date(START_OF_TEST.getTime() + 24 * HOUR - 1000);
        assert.equal(await statusFor('/api/profile/rentals/seller', OWNER), 'pending');
        clock = new Date(START_OF_TEST.getTime() + 24 * HOUR);
        assert.equal(await statusFor('/api/profile/rentals/seller', OWNER), 'expired');
        assert.equal(await statusFor('/api/profile/rentals/buyer', RENTER), 'expired');
    });

    test('an expired request cannot be accepted, declined, or cancelled', async () => {
        const postId = await newListing();
        const rentalId = await askOk(postId, '2026-07-10', '2026-07-12');
        clock = new Date(START_OF_TEST.getTime() + 25 * HOUR);
        assert.match((await setStatus(rentalId, 'approved')).body.error, /expired/i);
        assert.equal((await setStatus(rentalId, 'declined')).status, 409);
        assert.equal((await setStatus(rentalId, 'cancelled', RENTER)).status, 409);
        // The renter is free to ask again.
        assert.equal((await ask(postId, '2026-07-10', '2026-07-12')).status, 201);
    });

    test('accepted rentals never expire', async () => {
        const postId = await newListing();
        const rentalId = await book(postId, '2026-07-10', '2026-07-12');
        clock = new Date(START_OF_TEST.getTime() + 72 * HOUR);
        await app.request('/api/profile/rentals/seller', OWNER);
        assert.equal((await get(db, `SELECT status FROM Rental_Request WHERE rental_id = ?`, [rentalId])).status, 'approved');
    });
});

describe('cancelling', () => {
    // The rental starts July 10; July 10 begins at 07:00 UTC in California.
    async function bookedRental() {
        return book(await newListing(), '2026-07-10', '2026-07-12');
    }

    test('a pending request can be cancelled by the renter, free, at any time', async () => {
        const rentalId = await askOk(await newListing(), '2026-07-02', '2026-07-03');
        const { status, body } = await setStatus(rentalId, 'cancelled', RENTER);
        assert.equal(status, 200);
        assert.equal(body.rental.cancelled_by, 'renter');
        assert.equal(body.rental.late_cancellation, false);
    });

    test('an accepted rental is free to cancel until 48 hours before it starts', async () => {
        const rentalId = await bookedRental();
        clock = new Date('2026-07-08T07:00:00Z');
        const { body } = await setStatus(rentalId, 'cancelled', RENTER);
        assert.equal(body.rental.status, 'cancelled');
        assert.equal(body.rental.late_cancellation, false);
    });

    test('after that it is a late cancellation', async () => {
        const rentalId = await bookedRental();
        clock = new Date('2026-07-08T07:00:01Z');
        const { rentals } = await (await app.request('/api/profile/rentals/buyer', RENTER)).json();
        const { cancellation } = rentals.find((rental) => rental.rental_id === rentalId);
        assert.deepEqual(cancellation, { allowed: true, late: true, free_until: '2026-07-08T07:00:00.000Z' });

        const { body } = await setStatus(rentalId, 'cancelled', RENTER);
        assert.equal(body.rental.late_cancellation, true);
        assert.equal(body.rental.cancelled_by, 'renter');
    });

    test('an owner can cancel an accepted rental, which is never a late fee for the renter', async () => {
        const rentalId = await bookedRental();
        clock = new Date('2026-07-09T19:00:00Z');
        const { status, body } = await setStatus(rentalId, 'cancelled', OWNER);
        assert.equal(status, 200);
        assert.equal(body.rental.cancelled_by, 'owner');
        assert.equal(body.rental.late_cancellation, false);
    });

    test('a rental that is under way cannot be cancelled, and strangers cannot cancel at all', async () => {
        const rentalId = await bookedRental();
        assert.equal((await setStatus(rentalId, 'cancelled', OTHER)).status, 404);
        clock = new Date('2026-07-11T19:00:00Z');
        assert.match((await setStatus(rentalId, 'cancelled', RENTER)).body.error, /already started/i);
        assert.equal((await setStatus(rentalId, 'cancelled', OWNER)).status, 409);
    });

    test('an owner declines a pending request rather than cancelling it', async () => {
        const rentalId = await askOk(await newListing(), '2026-07-10', '2026-07-12');
        assert.match((await setStatus(rentalId, 'cancelled', OWNER)).body.error, /decline/i);
    });

    test('dates begin at midnight in the app timezone, through daylight saving changes', () => {
        assert.equal(startOfCalendarDate('2026-07-10').toISOString(), '2026-07-10T07:00:00.000Z');
        assert.equal(startOfCalendarDate('2026-01-10').toISOString(), '2026-01-10T08:00:00.000Z');
        // Clocks change at 2 a.m. on these days.
        assert.equal(startOfCalendarDate('2026-03-08').toISOString(), '2026-03-08T08:00:00.000Z');
        assert.equal(startOfCalendarDate('2026-11-01').toISOString(), '2026-11-01T07:00:00.000Z');
        assert.equal(startOfCalendarDate('2026-07-10', 'Asia/Kolkata').toISOString(), '2026-07-09T18:30:00.000Z');
    });
});

test('a listing with rental history cannot be deleted', async () => {
    const postId = await newListing();
    await askOk(postId, '2026-07-10', '2026-07-12');
    const response = await app.request(`/api/profile/listings/${postId}`, OWNER, { method: 'DELETE' });
    await rejected(response, 409, /archive/i);
});

test('seller history counts rental income without the deposit', async () => {
    const postId = await newListing({ deposit: 20, cleaning: 5 });
    const rentalId = await book(postId, '2026-07-10', '2026-07-12');
    const { orders } = await (await app.request('/api/profile/seller-history', OWNER)).json();
    const rental = orders.find((order) => order.rental_id === rentalId);
    assert.equal(rental.earned, 29);
    assert.equal(rental.rental_status, 'approved');
    assert.equal(rental.images.length, 1);
});

test('the booking migration keeps existing requests and clears rentals from carts', async (t) => {
    const legacy = openDatabase(path.join(dataDir, 'legacy.db'));
    t.after(() => closeDatabase(legacy));
    await exec(legacy, 'PRAGMA foreign_keys = ON;');
    await applyMigrations(legacy, { upTo: '008_listing_details_and_friends.sql' });
    await run(legacy, `INSERT INTO User (email, first_name) VALUES ('a@example.com', 'A'), ('b@example.com', 'B')`);
    await run(legacy, `INSERT INTO Closet (closet_id, name) VALUES (1, 'Legacy')`);
    await run(
        legacy,
        `INSERT INTO Post (post_id, closet_id, owner_id, title, item_condition, size, rent_price_per_day)
         VALUES (1, 1, 'a@example.com', 'Coat', 'good', 'Medium', 9.5), (2, 1, 'a@example.com', 'Hat', 'good', 'Medium', 5)`,
    );
    const order = await run(legacy, `INSERT INTO Transactions (email, status) VALUES ('b@example.com', 'purchased')`);
    const cart = await get(legacy, `SELECT transaction_id FROM Transactions WHERE email = 'b@example.com' AND status = 'pending'`);
    for (const [transactionId, postId, intent] of [
        [order.lastID, 1, 'rental'], [cart.transaction_id, 1, 'rental'], [cart.transaction_id, 2, 'purchase'],
    ]) {
        await run(
            legacy,
            `INSERT INTO Transaction_Listing (transaction_id, post_id, intent, unit_price) VALUES (?, ?, ?, 5)`,
            [transactionId, postId, intent],
        );
    }
    const insert = (id, status, start, end, created) => run(
        legacy,
        `INSERT INTO Rental_Request (rental_id, transaction_id, post_id, renter_email, seller_email, start_date, end_date, daily_rate, status, created_at)
         VALUES (?, ?, ?, 'b@example.com', 'a@example.com', ?, ?, 9.5, ?, ?)`,
        [id, order.lastID, 1, start, end, status, created],
    );
    await insert(7, 'pending', '2099-01-01', '2099-01-03', '2026-01-01 10:00:00');
    await applyMigrations(legacy);

    const request = await get(legacy, `SELECT * FROM Rental_Request WHERE rental_id = 7`);
    assert.deepEqual(
        [request.status, request.rental_days, request.daily_rate, request.total_amount, request.created_at],
        ['pending', 3, 9.5, 28.5, '2026-01-01 10:00:00'],
    );
    const { open } = await get(legacy, `SELECT expires_at > datetime('now', '+23 hours') AS open FROM Rental_Request WHERE rental_id = 7`);
    assert.equal(open, 1, 'a request waiting for a reply gets a fresh 24 hours');
    const inCart = await all(legacy, `SELECT post_id FROM Transaction_Listing WHERE transaction_id = ?`, [cart.transaction_id]);
    assert.deepEqual(inCart, [{ post_id: 2 }]);
    assert.deepEqual(await all(legacy, 'PRAGMA foreign_key_check'), []);
});
