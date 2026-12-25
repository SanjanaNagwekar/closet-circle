const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { all, closeDatabase, get, initializeDatabase, openDatabase, run } = require('../database');
const { insertListing, makeFriends, startTestApp } = require('./helpers');

// Every viewer type against every rent and sale visibility combination, on
// every surface that shows or acts on a listing: the item page, Explore,
// profile item counts, favorites, the cart, and rental requests.

const VISIBILITIES = ['public', 'friends', 'off'];
const OWNER = 'owner@example.com';
const VIEWERS = {
    signed_out: null,
    stranger: 'stranger@example.com',
    // Followed the owner before Phase 1; that is now only a pending request.
    follower: 'follower@example.com',
    friend: 'friend@example.com',
    owner: OWNER,
};
const START = '2099-03-01';
const END = '2099-03-03';

let db;
let app;
let dataDir;
let ownerPublicId;
const listings = [];

// What a viewer should see of an option with this visibility.
function reaches(visibility, viewerType) {
    if (visibility === 'off') return false;
    if (visibility === 'public' || viewerType === 'owner') return true;
    return viewerType === 'friend';
}

function expected(listing, viewerType) {
    const rent = reaches(listing.rent, viewerType);
    const sale = reaches(listing.sale, viewerType);
    return { rent, sale, visible: rent || sale };
}

function eachCase(callback) {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        for (const listing of listings) {
            callback({ viewerType, email, listing, label: `${viewerType} viewing rent:${listing.rent} sale:${listing.sale}` });
        }
    }
}

test.before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-matrix-'));
    db = openDatabase(path.join(dataDir, 'matrix.db'));
    await initializeDatabase(db);
    await run(
        db,
        `INSERT INTO User (email, first_name, last_name) VALUES
         ('owner@example.com', 'Olive', 'Owner'),
         ('friend@example.com', 'Fran', 'Friend'),
         ('stranger@example.com', 'Sam', 'Stranger'),
         ('follower@example.com', 'Flo', 'Follower')`,
    );
    await run(db, `INSERT INTO Closet (closet_id, name) VALUES (1, 'Test closet')`);
    await makeFriends(db, OWNER, 'friend@example.com');
    await run(
        db,
        `INSERT INTO Friend_Request (sender_email, recipient_email) VALUES ('follower@example.com', ?)`,
        [OWNER],
    );
    ownerPublicId = (await get(db, `SELECT public_id FROM User WHERE email = ?`, [OWNER])).public_id;

    for (const rent of VISIBILITIES) {
        for (const sale of VISIBILITIES) {
            const title = `Matrix rent ${rent} sale ${sale}`;
            const postId = await insertListing(db, { owner: OWNER, title, rent, sale });
            listings.push({ postId, title, rent, sale });
        }
    }
    app = await startTestApp(db, { uploadsPath: path.join(dataDir, 'uploads') });
});

test.after(async () => {
    if (app) await app.close();
    if (db) await closeDatabase(db);
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test('item page: hidden listings are a generic 404, visible ones show only allowed options', async () => {
    const missing = await app.request('/api/listings/999999', VIEWERS.friend);
    const missingBody = await missing.json();

    const checks = [];
    eachCase(({ viewerType, email, listing, label }) => {
        checks.push((async () => {
            const response = await app.request(`/api/listings/${listing.postId}`, email);
            const want = expected(listing, viewerType);
            if (viewerType !== 'owner' && !want.visible) {
                assert.equal(response.status, 404, label);
                assert.deepEqual(await response.json(), missingBody, `${label}: same body as a missing listing`);
                return;
            }
            assert.equal(response.status, 200, label);
            const { listing: body } = await response.json();
            assert.equal(Boolean(body.rent), want.rent, `${label}: rent`);
            assert.equal(Boolean(body.sale), want.sale, `${label}: sale`);
            assert.equal(body.viewer.can_rent, want.rent && ['stranger', 'follower', 'friend'].includes(viewerType), `${label}: can_rent`);
            assert.equal(body.viewer.can_buy, want.sale && ['stranger', 'follower', 'friend'].includes(viewerType), `${label}: can_buy`);
            if (!want.rent) assert.equal(JSON.stringify(body).includes('price_per_day'), false, `${label}: no rent price`);
            assert.equal(JSON.stringify(body).includes('@'), false, `${label}: no emails`);
        })());
    });
    await Promise.all(checks);
});

test('Explore and search list exactly the listings with a visible option', async () => {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        const response = await app.request('/api/listings?q=Matrix&pageSize=48', email);
        assert.equal(response.status, 200);
        const body = await response.json();
        const shown = new Map(body.listings.map((card) => [card.post_id, card]));
        const want = listings.filter((listing) => expected(listing, viewerType).visible);
        assert.equal(body.total, want.length, `${viewerType}: total`);
        assert.deepEqual([...shown.keys()].sort(), want.map((listing) => listing.postId).sort(), viewerType);
        for (const listing of want) {
            const card = shown.get(listing.postId);
            const options = expected(listing, viewerType);
            assert.equal(Boolean(card.rent), options.rent, `${viewerType} card rent ${listing.title}`);
            assert.equal(Boolean(card.sale), options.sale, `${viewerType} card sale ${listing.title}`);
        }

        for (const option of ['rent', 'sale']) {
            const filtered = await (await app.request(`/api/listings?q=Matrix&option=${option}&pageSize=48`, email)).json();
            assert.deepEqual(
                filtered.listings.map((card) => card.post_id).sort(),
                listings.filter((listing) => expected(listing, viewerType)[option]).map((listing) => listing.postId).sort(),
                `${viewerType} option=${option}`,
            );
        }
    }
});

test('profiles list and count only what the viewer can see', async () => {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        const body = await (await app.request(`/api/users/${ownerPublicId}/listings`, email)).json();
        const visible = listings.filter((listing) => expected(listing, viewerType).visible);
        assert.deepEqual(
            body.listings.map((card) => card.post_id).sort(),
            visible.map((listing) => listing.postId).sort(),
            viewerType,
        );
        assert.deepEqual(body.counts, {
            total: visible.length,
            rent: listings.filter((listing) => expected(listing, viewerType).rent).length,
            sale: listings.filter((listing) => expected(listing, viewerType).sale).length,
        }, `${viewerType} counts`);
    }
});

test('favorites: hidden listings cannot be saved and never appear in the list', async () => {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        for (const listing of listings) {
            const response = await app.request('/api/profile/wishlist', email, {
                method: 'POST',
                body: JSON.stringify({ post_id: listing.postId }),
            });
            const label = `${viewerType} favorite rent:${listing.rent} sale:${listing.sale}`;
            if (!email) assert.equal(response.status, 401, label);
            else if (viewerType === 'owner') assert.equal(response.status, 409, label);
            else assert.equal(response.status, expected(listing, viewerType).visible ? 201 : 404, label);
        }
        if (!email) continue;
        const { wishlist } = await (await app.request('/api/profile/wishlist', email)).json();
        const want = viewerType === 'owner'
            ? []
            : listings.filter((listing) => expected(listing, viewerType).visible).map((listing) => listing.postId);
        assert.deepEqual(wishlist.map((card) => card.post_id).sort(), want.sort(), `${viewerType} wishlist`);
    }

    // A favorite saved before the owner hid the listing drops out of the list.
    await run(db, `INSERT OR IGNORE INTO Wishlist (email, post_id) VALUES (?, ?)`, [VIEWERS.stranger, listings[0].postId]);
    await run(db, `UPDATE Post SET rent_visibility = 'friends', sale_visibility = 'friends' WHERE post_id = ?`, [listings[0].postId]);
    const { wishlist } = await (await app.request('/api/profile/wishlist', VIEWERS.stranger)).json();
    assert.equal(wishlist.some((card) => card.post_id === listings[0].postId), false);
    await run(
        db,
        `UPDATE Post SET rent_visibility = ?, sale_visibility = ? WHERE post_id = ?`,
        [listings[0].rent, listings[0].sale, listings[0].postId],
    );
});

test('cart: only listings the shopper may buy can be added', async () => {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        for (const listing of listings) {
            const options = expected(listing, viewerType);
            const response = await app.request('/api/profile/cart/items', email, {
                method: 'POST',
                body: JSON.stringify({ postId: listing.postId }),
            });
            const label = `${viewerType} buying rent:${listing.rent} sale:${listing.sale}`;
            if (!email) assert.equal(response.status, 401, label);
            else if (viewerType === 'owner') assert.equal(response.status, 400, label);
            else if (!options.visible) assert.equal(response.status, 404, label);
            else assert.equal(response.status, options.sale ? 201 : 409, label);
        }
        if (!email || viewerType === 'owner') continue;
        const { cart } = await (await app.request('/api/profile/cart', email)).json();
        for (const item of cart) {
            await app.request(`/api/profile/cart/items/${item.post_id}`, email, { method: 'DELETE' });
        }
    }
});

test('availability is shown only to people who can see the rental', async () => {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        for (const listing of listings) {
            const response = await app.request(`/api/listings/${listing.postId}/availability`, email);
            const label = `${viewerType} availability rent:${listing.rent} sale:${listing.sale}`;
            assert.equal(response.status, expected(listing, viewerType).rent ? 200 : 404, label);
        }
    }
});

test('rental requests are accepted only for listings the renter may rent', async () => {
    for (const [viewerType, email] of Object.entries(VIEWERS)) {
        for (const listing of listings) {
            const options = expected(listing, viewerType);
            const response = await app.request(`/api/listings/${listing.postId}/rental-requests`, email, {
                method: 'POST',
                // Three days at the fixture's $8 a day.
                body: JSON.stringify({ startDate: START, endDate: END, total: 24 }),
            });
            const label = `${viewerType} renting rent:${listing.rent} sale:${listing.sale}`;
            if (!email) assert.equal(response.status, 401, label);
            else if (viewerType === 'owner') assert.equal(response.status, 400, label);
            else if (!options.visible) assert.equal(response.status, 404, label);
            else assert.equal(response.status, options.rent ? 201 : 409, label);
        }
        if (!email) continue;
        const requests = await all(db, `SELECT post_id FROM Rental_Request WHERE renter_email = ?`, [email]);
        const rentable = viewerType === 'owner' ? [] : listings.filter((listing) => expected(listing, viewerType).rent);
        assert.deepEqual(
            requests.map((row) => row.post_id).sort(),
            rentable.map((listing) => listing.postId).sort(),
            viewerType,
        );
    }
});

test('a listing hidden after it was added to a cart cannot be checked out', async () => {
    const listing = listings.find((entry) => entry.rent === 'public' && entry.sale === 'public');
    const add = await app.request('/api/profile/cart/items', VIEWERS.stranger, {
        method: 'POST',
        body: JSON.stringify({ postId: listing.postId, intent: 'purchase' }),
    });
    assert.equal(add.status, 201);

    // Changed directly in the database, so the editor's clean-up does not run.
    await run(db, `UPDATE Post SET sale_visibility = 'friends', rent_visibility = 'friends' WHERE post_id = ?`, [listing.postId]);
    const { cart } = await (await app.request('/api/profile/cart', VIEWERS.stranger)).json();
    assert.equal(cart.some((item) => item.post_id === listing.postId), false);

    const checkout = await app.request('/api/profile/cart/checkout', VIEWERS.stranger, { method: 'POST' });
    assert.equal(checkout.status, 409);
    assert.equal((await checkout.json()).removedCount, 1);
    const purchased = await get(
        db,
        `SELECT COUNT(*) AS count FROM Transaction_Listing TL JOIN Transactions T USING (transaction_id)
         WHERE T.email = ? AND T.status = 'purchased' AND TL.post_id = ? AND TL.intent = 'purchase'`,
        [VIEWERS.stranger, listing.postId],
    );
    assert.equal(purchased.count, 0);
});
