const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { closeDatabase, get, initializeDatabase, openDatabase, run } = require('../database');
const { today } = require('../dates');
const { sendRentalRequest, startTestApp } = require('./helpers');

const TEST_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-rentals-'));
const TEST_DATABASE_PATH = path.join(TEST_DATA_DIR, 'closet-circle.db');
const START_DATE = '2099-07-10';
const END_DATE = '2099-07-13';
const LATER_START_DATE = '2099-07-20';
const LATER_END_DATE = '2099-07-22';

let app;
let database;
let listing;
let renterOneRequestId;
let renterTwoRequestId;
let laterRequestId;

function request(...parameters) {
    return app.request(...parameters);
}

async function requestRental(email, startDate = START_DATE, endDate = END_DATE) {
    const response = await sendRentalRequest(request, { postId: listing.post_id, as: email, startDate, endDate });
    assert.equal(response.status, 201);
}

test.before(async () => {
    database = openDatabase(TEST_DATABASE_PATH);
    await initializeDatabase(database, { seed: true });
    await run(
        database,
        `INSERT INTO User (email, first_name, last_name) VALUES
         ('renter-one@example.com', 'Renter', 'One'),
         ('renter-two@example.com', 'Renter', 'Two'),
         ('renter-three@example.com', 'Renter', 'Three'),
         ('renter-four@example.com', 'Renter', 'Four')`,
    );

    listing = await get(
        database,
        `SELECT P.post_id, P.owner_id
         FROM Post P
         WHERE P.rent_visibility = 'public'
           AND P.listing_status = 'published'
           AND NOT EXISTS (
               SELECT 1
               FROM Transaction_Listing TL
               JOIN Transactions T USING (transaction_id)
               WHERE TL.post_id = P.post_id
                 AND TL.intent = 'purchase'
                 AND T.status = 'purchased'
           )
         ORDER BY P.post_id DESC
         LIMIT 1`,
    );
    await run(database, `UPDATE Post SET sale_visibility = 'public', sale_price = 40 WHERE post_id = ?`, [listing.post_id]);

    app = await startTestApp(database, { uploadsPath: path.join(TEST_DATA_DIR, 'uploads') });
});

test.after(async () => {
    if (app) await app.close();
    if (database) await closeDatabase(database);
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

test('two renters can ask for overlapping dates', async () => {
    await requestRental('renter-one@example.com');
    await requestRental('renter-two@example.com');
    await requestRental('renter-four@example.com', LATER_START_DATE, LATER_END_DATE);

    const renterOne = await get(
        database,
        `SELECT rental_id, status FROM Rental_Request WHERE renter_email = ?`,
        ['renter-one@example.com'],
    );
    const renterTwo = await get(
        database,
        `SELECT rental_id, status FROM Rental_Request WHERE renter_email = ?`,
        ['renter-two@example.com'],
    );
    const later = await get(
        database,
        `SELECT rental_id, status FROM Rental_Request WHERE renter_email = ?`,
        ['renter-four@example.com'],
    );
    renterOneRequestId = renterOne.rental_id;
    renterTwoRequestId = renterTwo.rental_id;
    laterRequestId = later.rental_id;
    assert.equal(renterOne.status, 'pending');
    assert.equal(renterTwo.status, 'pending');
    assert.equal(later.status, 'pending');
});

test('only the seller can approve a pending request', async () => {
    const renterResponse = await request(
        `/api/profile/rentals/${renterOneRequestId}/status`,
        'renter-one@example.com',
        {
            method: 'PATCH',
            body: JSON.stringify({ status: 'approved' }),
        },
    );
    assert.equal(renterResponse.status, 404);

    const sellerResponse = await request(
        `/api/profile/rentals/${renterOneRequestId}/status`,
        listing.owner_id,
        {
            method: 'PATCH',
            body: JSON.stringify({ status: 'approved' }),
        },
    );
    assert.equal(sellerResponse.status, 200);
    const body = await sellerResponse.json();
    assert.equal(body.rental.status, 'approved');
    assert.equal(body.autoDeclinedCount, 1);
});

test('approving a request declines overlapping pending requests only', async () => {
    const overlapping = await get(
        database,
        `SELECT status, decision_at FROM Rental_Request WHERE rental_id = ?`,
        [renterTwoRequestId],
    );
    const later = await get(
        database,
        `SELECT status FROM Rental_Request WHERE rental_id = ?`,
        [laterRequestId],
    );
    assert.equal(overlapping.status, 'declined');
    assert.ok(overlapping.decision_at, 'auto-declined requests record a decision time');
    assert.equal(later.status, 'pending');
});

test('rentals shorter than two days are rejected', async () => {
    const response = await sendRentalRequest(request, {
        postId: listing.post_id,
        as: 'renter-three@example.com',
        startDate: '2099-08-01',
        endDate: '2099-08-01',
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /at least 2 days/i);
});

test('an auto-declined overlapping request cannot be approved', async () => {
    const response = await request(
        `/api/profile/rentals/${renterTwoRequestId}/status`,
        listing.owner_id,
        {
            method: 'PATCH',
            body: JSON.stringify({ status: 'approved' }),
        },
    );
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /already been decided/i);
});

test('an item committed to an approved rental cannot be purchased', async () => {
    const response = await request('/api/profile/cart/items', 'renter-two@example.com', {
        method: 'POST',
        body: JSON.stringify({
            postId: listing.post_id,
            intent: 'purchase',
        }),
    });
    assert.equal(response.status, 409);
    assert.match((await response.json()).error, /committed to a rental/i);
});

test('a renter can cancel a pending request', async () => {
    const response = await request(
        `/api/profile/rentals/${laterRequestId}/status`,
        'renter-four@example.com',
        {
            method: 'PATCH',
            body: JSON.stringify({ status: 'cancelled' }),
        },
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).rental.status, 'cancelled');
});

test('the seller can complete an approved rental', async () => {
    const todayDate = today();
    await run(
        database,
        `UPDATE Rental_Request SET start_date = ?, end_date = ? WHERE rental_id = ?`,
        [todayDate, todayDate, renterOneRequestId],
    );
    const response = await request(
        `/api/profile/rentals/${renterOneRequestId}/status`,
        listing.owner_id,
        {
            method: 'PATCH',
            body: JSON.stringify({ status: 'completed' }),
        },
    );
    assert.equal(response.status, 200);
    assert.equal((await response.json()).rental.status, 'completed');
});

test('buyer and seller rental views are scoped to the authenticated user', async () => {
    const [buyerResponse, sellerResponse, otherBuyerResponse] = await Promise.all([
        request('/api/profile/rentals/buyer', 'renter-one@example.com'),
        request('/api/profile/rentals/seller', listing.owner_id),
        request('/api/profile/rentals/buyer', 'renter-two@example.com'),
    ]);
    const buyerRentals = (await buyerResponse.json()).rentals;
    const sellerRentals = (await sellerResponse.json()).rentals;
    const otherBuyerRentals = (await otherBuyerResponse.json()).rentals;

    assert.equal(buyerRentals.length, 1);
    assert.equal(buyerRentals[0].status, 'completed');
    assert.equal(sellerRentals.length >= 2, true);
    assert.equal(otherBuyerRentals.length, 1);
    assert.equal(JSON.stringify([buyerRentals, sellerRentals]).includes('@'), false);
    assert.equal(otherBuyerRentals[0].status, 'declined');
});

test('past rental dates are rejected', async () => {
    const response = await sendRentalRequest(request, {
        postId: listing.post_id,
        as: 'renter-one@example.com',
        startDate: '2020-01-01',
        endDate: '2020-01-03',
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /past/i);
});

test('a completed rental no longer blocks purchase and pending requests are declined', async () => {
    await requestRental('renter-three@example.com');

    const addResponse = await request('/api/profile/cart/items', 'renter-two@example.com', {
        method: 'POST',
        body: JSON.stringify({
            postId: listing.post_id,
            intent: 'purchase',
        }),
    });
    assert.equal(addResponse.status, 201);

    const checkoutResponse = await request('/api/profile/cart/checkout', 'renter-two@example.com', {
        method: 'POST',
    });
    assert.equal(checkoutResponse.status, 200);

    const pendingRequest = await get(
        database,
        `SELECT status FROM Rental_Request WHERE renter_email = ? AND post_id = ?`,
        ['renter-three@example.com', listing.post_id],
    );
    const purchasedListing = await get(
        database,
        `SELECT listing_status FROM Post WHERE post_id = ?`,
        [listing.post_id],
    );
    assert.equal(pendingRequest.status, 'declined');
    assert.equal(purchasedListing.listing_status, 'archived');
});
