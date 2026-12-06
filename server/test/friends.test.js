const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { closeDatabase, get, initializeDatabase, openDatabase, run } = require('../database');
const { insertListing, startTestApp } = require('./helpers');

const VALID_PNG = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nHQAAAAASUVORK5CYII=',
    'base64',
);

let db;
let app;
let dataDir;
const people = {};

async function publicId(email) {
    return (await get(db, `SELECT public_id FROM User WHERE email = ?`, [email])).public_id;
}

async function sendRequest(from, to) {
    return app.request('/api/friends/requests', from, {
        method: 'POST',
        body: JSON.stringify({ user: people[to] }),
    });
}

async function respond(as, requestId, action) {
    return app.request(`/api/friends/requests/${requestId}`, as, {
        method: 'PATCH',
        body: JSON.stringify({ action }),
    });
}

async function status(as, other) {
    return (await (await app.request(`/api/friends/status/${people[other]}`, as)).json()).status;
}

async function requestRental(email, postId, startDate, endDate) {
    const add = await app.request('/api/profile/cart/items', email, {
        method: 'POST',
        body: JSON.stringify({ postId, intent: 'rental', startDate, endDate }),
    });
    assert.equal(add.status, 201, `${email} add rental`);
    const checkout = await app.request('/api/profile/cart/checkout', email, { method: 'POST' });
    assert.equal(checkout.status, 200, `${email} checkout`);
    return (await get(
        db,
        `SELECT rental_id FROM Rental_Request WHERE renter_email = ? AND post_id = ? ORDER BY rental_id DESC LIMIT 1`,
        [email, postId],
    )).rental_id;
}

test.before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-friends-'));
    db = openDatabase(path.join(dataDir, 'friends.db'));
    await initializeDatabase(db);
    await run(
        db,
        `INSERT INTO User (email, first_name, last_name) VALUES
         ('ana@example.com', 'Ana', 'A'),
         ('ben@example.com', 'Ben', 'B'),
         ('cal@example.com', 'Cal', 'C'),
         ('dee@example.com', 'Dee', 'D')`,
    );
    await run(db, `INSERT INTO Closet (closet_id, name) VALUES (1, 'Test closet')`);
    for (const email of ['ana@example.com', 'ben@example.com', 'cal@example.com', 'dee@example.com']) {
        people[email] = await publicId(email);
    }
    app = await startTestApp(db, { uploadsPath: path.join(dataDir, 'uploads') });
});

test.after(async () => {
    if (app) await app.close();
    if (db) await closeDatabase(db);
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test('friend requests move through pending, accepted, declined, cancelled, and removed', async () => {
    const sent = await sendRequest('ana@example.com', 'ben@example.com');
    assert.equal(sent.status, 201);
    const { request_id: requestId } = await sent.json();
    assert.equal(await status('ana@example.com', 'ben@example.com'), 'outgoing');
    assert.equal(await status('ben@example.com', 'ana@example.com'), 'incoming');

    // Sending again is a no-op; the sender cannot accept their own request;
    // strangers to the request cannot see it.
    assert.equal((await sendRequest('ana@example.com', 'ben@example.com')).status, 200);
    assert.equal((await respond('ana@example.com', requestId, 'accept')).status, 403);
    assert.equal((await respond('cal@example.com', requestId, 'accept')).status, 404);
    assert.equal((await respond('ben@example.com', requestId, 'cancel')).status, 403);

    assert.equal((await respond('ben@example.com', requestId, 'accept')).status, 200);
    assert.equal(await status('ana@example.com', 'ben@example.com'), 'friends');
    assert.equal(await status('ben@example.com', 'ana@example.com'), 'friends');
    assert.equal((await respond('ben@example.com', requestId, 'decline')).status, 409);
    assert.equal((await sendRequest('ben@example.com', 'ana@example.com')).status, 409);

    // Decline and cancel.
    const toCal = await (await sendRequest('ana@example.com', 'cal@example.com')).json();
    assert.equal((await respond('cal@example.com', toCal.request_id, 'decline')).status, 200);
    assert.equal(await status('ana@example.com', 'cal@example.com'), 'none');
    const again = await (await sendRequest('ana@example.com', 'cal@example.com')).json();
    assert.equal((await respond('ana@example.com', again.request_id, 'cancel')).status, 200);
    assert.equal(await status('cal@example.com', 'ana@example.com'), 'none');

    // Asking someone who already asked you accepts their request.
    await sendRequest('dee@example.com', 'cal@example.com');
    const crossed = await (await sendRequest('cal@example.com', 'dee@example.com')).json();
    assert.equal(crossed.status, 'friends');

    // Removing a friend.
    const removed = await app.request(`/api/friends/${people['ben@example.com']}`, 'ana@example.com', { method: 'DELETE' });
    assert.equal(removed.status, 204);
    assert.equal(await status('ben@example.com', 'ana@example.com'), 'none');
    const removeAgain = await app.request(`/api/friends/${people['ben@example.com']}`, 'ana@example.com', { method: 'DELETE' });
    assert.equal(removeAgain.status, 404);

    const counts = await get(db, `SELECT COUNT(*) AS open FROM Friend_Request WHERE status IN ('pending', 'accepted')`);
    assert.equal(counts.open, 1, 'only Cal and Dee are still connected');
});

test('a one-way follow or a pending request grants no access to friends-only listings', async () => {
    // Fresh pair: Ben follows Ana (a pending request after the migration).
    await sendRequest('ben@example.com', 'ana@example.com');
    const postId = await insertListing(db, {
        owner: 'ana@example.com', title: 'Friends-only coat', rent: 'friends', sale: 'friends',
    });
    assert.equal((await app.request(`/api/listings/${postId}`, 'ben@example.com')).status, 404);
    const add = await app.request('/api/profile/cart/items', 'ben@example.com', {
        method: 'POST',
        body: JSON.stringify({ postId, intent: 'rental', startDate: '2099-04-01', endDate: '2099-04-03' }),
    });
    assert.equal(add.status, 404);

    const { incoming } = await (await app.request('/api/friends', 'ana@example.com')).json();
    const fromBen = incoming.find((entry) => entry.person.public_id === people['ben@example.com']);
    assert.equal((await respond('ana@example.com', fromBen.request_id, 'accept')).status, 200);
    assert.equal((await app.request(`/api/listings/${postId}`, 'ben@example.com')).status, 200);
});

test('removing a friend removes access but keeps accepted rentals', async () => {
    // Ana and Ben are friends (previous test).
    const postId = await insertListing(db, {
        owner: 'ana@example.com', title: 'Friends-only dress', rent: 'friends', sale: 'off',
    });
    const accepted = await requestRental('ben@example.com', postId, '2099-05-01', '2099-05-03');
    const pending = await requestRental('ben@example.com', postId, '2099-06-01', '2099-06-03');
    const approve = await app.request(`/api/profile/rentals/${accepted}/status`, 'ana@example.com', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approve.status, 200);
    // Something still sitting in Ben's cart.
    await app.request('/api/profile/cart/items', 'ben@example.com', {
        method: 'POST',
        body: JSON.stringify({ postId, intent: 'rental', startDate: '2099-07-01', endDate: '2099-07-03' }),
    });

    const removed = await app.request(`/api/friends/${people['ana@example.com']}`, 'ben@example.com', { method: 'DELETE' });
    assert.equal(removed.status, 204);

    assert.equal((await app.request(`/api/listings/${postId}`, 'ben@example.com')).status, 404);
    const rentals = await (await app.request('/api/profile/rentals/buyer', 'ben@example.com')).json();
    const statusOf = (id) => rentals.rentals.find((rental) => rental.rental_id === id)?.status;
    assert.equal(statusOf(accepted), 'approved');
    assert.equal(statusOf(pending), 'declined');
    const { cart } = await (await app.request('/api/profile/cart', 'ben@example.com')).json();
    assert.equal(cart.some((item) => item.post_id === postId), false);
});

test('changing a listing to friends only declines pending requests from non-friends', async () => {
    // Cal and Dee are friends; Ana is a stranger to Cal.
    const postId = await insertListing(db, {
        owner: 'cal@example.com', title: 'Public jacket', rent: 'public', sale: 'public',
    });
    const fromFriend = await requestRental('dee@example.com', postId, '2099-08-01', '2099-08-03');
    const fromStranger = await requestRental('ana@example.com', postId, '2099-08-10', '2099-08-12');
    const approvedStranger = await requestRental('ana@example.com', postId, '2099-09-10', '2099-09-12');
    await app.request(`/api/profile/rentals/${approvedStranger}/status`, 'cal@example.com', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
    });

    const listing = (await (await app.request('/api/profile/listings', 'cal@example.com')).json())
        .listings.find((entry) => entry.post_id === postId);
    const form = new FormData();
    const values = {
        title: listing.title,
        description: listing.description,
        itemCondition: listing.item_condition,
        size: listing.size,
        salePrice: String(listing.sale_price),
        rentPricePerDay: String(listing.rent_price_per_day),
        rentVisibility: 'friends',
        saleVisibility: 'public',
        prohibitedItemsConfirmed: 'true',
        categories: JSON.stringify(listing.categories),
        existingImages: JSON.stringify(listing.images),
        status: 'published',
    };
    for (const [key, value] of Object.entries(values)) form.set(key, value);
    form.append('images', new Blob([VALID_PNG], { type: 'image/png' }), 'photo.png');
    const update = await fetch(`${app.baseUrl}/api/profile/listings/${postId}`, {
        method: 'PUT',
        headers: { 'x-test-user': 'cal@example.com' },
        body: form,
    });
    assert.equal(update.status, 200);
    assert.equal((await update.json()).autoDeclinedCount, 1);

    const statusOf = async (rentalId) => (await get(db, `SELECT status FROM Rental_Request WHERE rental_id = ?`, [rentalId])).status;
    assert.equal(await statusOf(fromFriend), 'pending');
    assert.equal(await statusOf(fromStranger), 'declined');
    assert.equal(await statusOf(approvedStranger), 'approved');

    // "Rent to friends only, sell publicly": Ana can still buy, not rent.
    const asStranger = await (await app.request(`/api/listings/${postId}`, 'ana@example.com')).json();
    assert.equal(asStranger.listing.rent, null);
    assert.equal(asStranger.listing.sale.price, listing.sale_price);
    const asFriend = await (await app.request(`/api/listings/${postId}`, 'dee@example.com')).json();
    assert.equal(asFriend.listing.rent.price_per_day, listing.rent_price_per_day);
    assert.equal(asFriend.listing.rent.visibility, 'friends');
    assert.equal(asFriend.listing.viewer.can_rent, true);
    const signedOut = await (await app.request(`/api/listings/${postId}`, null)).json();
    assert.equal(signedOut.listing.rent, null);
    assert.equal(signedOut.listing.viewer.can_buy, false);
});

test('a request from someone who lost access cannot be approved', async () => {
    const postId = await insertListing(db, {
        owner: 'cal@example.com', title: 'Friends rental', rent: 'friends', sale: 'off',
    });
    const rentalId = await requestRental('dee@example.com', postId, '2099-10-01', '2099-10-03');
    // Ended directly in the database, so the clean-up does not run first.
    await run(
        db,
        `UPDATE Friend_Request SET status = 'removed'
         WHERE status = 'accepted' AND 'dee@example.com' IN (sender_email, recipient_email)`,
    );
    const approve = await app.request(`/api/profile/rentals/${rentalId}/status`, 'cal@example.com', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'approved' }),
    });
    assert.equal(approve.status, 409);
});
