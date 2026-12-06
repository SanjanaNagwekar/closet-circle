const test = require('node:test');
const { after, before, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const express = require('express');

process.env.APP_TIMEZONE = 'America/Los_Angeles';

const { closeDatabase, get, initializeDatabase, openDatabase, run } = require('../database');
const { appTimeZone, isCalendarDate, today } = require('../dates');
const cartRouter = require('../routes/cart');
const rentalsRouter = require('../routes/rentals');

// 10:30 p.m. Pacific on July 9, 2026, which is already July 10 in UTC.
const LATE_EVENING_PACIFIC = new Date('2026-07-10T05:30:00Z');

test('today uses the app timezone, not UTC, in the late evening', () => {
    assert.equal(LATE_EVENING_PACIFIC.toISOString().slice(0, 10), '2026-07-10');
    assert.equal(today({ now: LATE_EVENING_PACIFIC }), '2026-07-09');
});

test('today rolls over at midnight Pacific in both standard and daylight time', () => {
    // Daylight time (UTC-7): midnight Pacific is 07:00 UTC.
    assert.equal(today({ now: new Date('2026-07-10T06:59:59Z') }), '2026-07-09');
    assert.equal(today({ now: new Date('2026-07-10T07:00:00Z') }), '2026-07-10');
    // Standard time (UTC-8): midnight Pacific is 08:00 UTC.
    assert.equal(today({ now: new Date('2026-01-15T07:59:59Z') }), '2026-01-14');
    assert.equal(today({ now: new Date('2026-01-15T08:00:00Z') }), '2026-01-15');
});

test('today honors an explicit timezone', () => {
    assert.equal(today({ now: LATE_EVENING_PACIFIC, timeZone: 'UTC' }), '2026-07-10');
    assert.equal(today({ now: LATE_EVENING_PACIFIC, timeZone: 'America/New_York' }), '2026-07-10');
});

test('APP_TIMEZONE defaults to Los Angeles and rejects unknown zones', () => {
    assert.equal(appTimeZone({}), 'America/Los_Angeles');
    assert.equal(appTimeZone({ APP_TIMEZONE: ' America/Chicago ' }), 'America/Chicago');
    assert.throws(() => appTimeZone({ APP_TIMEZONE: 'Mars/Olympus_Mons' }), /APP_TIMEZONE/);
});

test('isCalendarDate accepts real YYYY-MM-DD dates only', () => {
    assert.equal(isCalendarDate('2028-02-29'), true);
    assert.equal(isCalendarDate('2026-02-29'), false);
    assert.equal(isCalendarDate('2026-13-01'), false);
    assert.equal(isCalendarDate('2026-7-1'), false);
    assert.equal(isCalendarDate(20260701), false);
});

describe('rental routes at the late-evening timezone boundary', () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-dates-'));
    let baseUrl;
    let database;
    let listing;
    let server;

    function request(pathname, email, options = {}) {
        return fetch(`${baseUrl}${pathname}`, {
            ...options,
            headers: { 'content-type': 'application/json', 'x-test-user': email },
        });
    }

    async function requestRental(email, startDate, endDate) {
        const added = await request('/api/profile/cart/items', email, {
            method: 'POST',
            body: JSON.stringify({ postId: listing.post_id, intent: 'rental', startDate, endDate }),
        });
        return added;
    }

    async function checkout(email) {
        const response = await request('/api/profile/cart/checkout', email, { method: 'POST' });
        assert.equal(response.status, 200);
        const rental = await get(
            database,
            `SELECT rental_id FROM Rental_Request WHERE renter_email = ? ORDER BY rental_id DESC`,
            [email],
        );
        return rental.rental_id;
    }

    function setStatus(rentalId, status) {
        return request(`/api/profile/rentals/${rentalId}/status`, listing.owner_id, {
            method: 'PATCH',
            body: JSON.stringify({ status }),
        });
    }

    before(async () => {
        database = openDatabase(path.join(dataDir, 'closet-circle.db'));
        await initializeDatabase(database, { seed: true });
        await run(
            database,
            `INSERT INTO User (email, first_name, last_name) VALUES
             ('evening-one@example.com', 'Evening', 'One'),
             ('evening-two@example.com', 'Evening', 'Two')`,
        );
        listing = await get(
            database,
            `SELECT post_id, owner_id FROM Post
             WHERE rent_visibility = 'public' AND listing_status = 'published'
             ORDER BY post_id DESC LIMIT 1`,
        );

        const testAuth = {
            requireUser: [(req, res, next) => {
                req.currentUser = { email: req.headers['x-test-user'] };
                next();
            }],
        };
        const clock = { now: () => LATE_EVENING_PACIFIC };
        const app = express();
        app.use(express.json());
        app.use('/api/profile/cart', cartRouter(database, testAuth, clock));
        app.use('/api/profile/rentals', rentalsRouter(database, testAuth, clock));
        app.use((error, req, res, next) => {
            res.status(error.statusCode || 500).json({ error: error.message });
        });
        server = await new Promise((resolve) => {
            const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
        });
        baseUrl = `http://127.0.0.1:${server.address().port}`;
    });

    after(async () => {
        if (server) await new Promise((resolve) => server.close(resolve));
        if (database) await closeDatabase(database);
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    test('a request starting today is accepted late in the evening', async () => {
        const response = await requestRental('evening-one@example.com', '2026-07-09', '2026-07-10');
        assert.equal(response.status, 201);
    });

    test('yesterday is still rejected as in the past', async () => {
        const response = await requestRental('evening-two@example.com', '2026-07-08', '2026-07-09');
        assert.equal(response.status, 400);
        assert.match((await response.json()).error, /past/i);
    });

    test('a request ending today can still be approved', async () => {
        const rentalId = await checkout('evening-one@example.com');
        // Move it to end today, which the UTC date would treat as already over.
        await run(
            database,
            `UPDATE Rental_Request SET start_date = '2026-07-08', end_date = '2026-07-09' WHERE rental_id = ?`,
            [rentalId],
        );
        const response = await setStatus(rentalId, 'approved');
        assert.equal(response.status, 200);
        assert.equal((await response.json()).rental.status, 'approved');
    });

    test('a rental starting tomorrow cannot be marked returned yet', async () => {
        const added = await requestRental('evening-two@example.com', '2026-07-10', '2026-07-11');
        assert.equal(added.status, 201);
        const rentalId = await checkout('evening-two@example.com');
        assert.equal((await setStatus(rentalId, 'approved')).status, 200);

        const response = await setStatus(rentalId, 'completed');
        assert.equal(response.status, 409);
        assert.match((await response.json()).error, /not started/i);
    });

    test('invalid status changes are rejected by validation', async () => {
        const badStatus = await setStatus(1, 'shipped');
        assert.equal(badStatus.status, 400);
        assert.equal((await badStatus.json()).error, 'Invalid rental status');

        const badId = await request('/api/profile/rentals/abc/status', listing.owner_id, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'approved' }),
        });
        assert.equal(badId.status, 400);
        assert.equal((await badId.json()).error, 'Invalid rental request');
    });

    test('invalid calendar dates are rejected by validation', async () => {
        const response = await requestRental('evening-one@example.com', '2026-02-30', '2026-03-01');
        assert.equal(response.status, 400);
        assert.equal((await response.json()).error, 'Choose valid rental dates');
    });
});
