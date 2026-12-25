// Shared test doubles. Requests name their user in an `x-test-user`
// header instead of carrying an Auth0 token.

function currentUserFromHeader(req) {
    const email = req.headers['x-test-user'];
    return typeof email === 'string' && email ? { email } : null;
}

const testAuth = {
    requireUser: [
        (req, res, next) => {
            const user = currentUserFromHeader(req);
            if (!user) {
                res.status(401).json({ error: 'Authentication required' });
                return;
            }
            req.currentUser = user;
            next();
        },
    ],
    optionalUser: [
        (req, res, next) => {
            const user = currentUserFromHeader(req);
            if (user) req.currentUser = user;
            next();
        },
    ],
};

module.exports = { testAuth };

// A full API app over `db` with the test auth: the marketplace, friends,
// cart, rentals, favorites, and the listing editor. Pass `assistant` (a
// read-only `readDb` and the assistant router's options) to include the
// assistant.
async function startTestApp(db, { uploadsPath, now, assistant } = {}) {
    const express = require('express');
    const os = require('node:os');
    const path = require('node:path');
    const { createImageUpload } = require('../listing-storage');
    const assistantRouter = require('../routes/assistant');
    const bookingsRouter = require('../routes/bookings');
    const cartRouter = require('../routes/cart');
    const friendsRouter = require('../routes/friends');
    const listingsRouter = require('../routes/listings');
    const marketplaceRouter = require('../routes/marketplace');
    const profileRouter = require('../routes/profile');
    const rentalsRouter = require('../routes/rentals');

    const clock = now ? { now } : {};
    const uploads = uploadsPath || path.join(os.tmpdir(), 'closet-circle-test-uploads');
    const app = express();
    app.use(express.json());
    app.use('/api/profile/cart', cartRouter(db, testAuth));
    app.use('/api/profile/rentals', rentalsRouter(db, testAuth, clock));
    app.use('/api/profile/listings', listingsRouter(db, testAuth, {
        imageUpload: createImageUpload(uploads),
        uploadsPath: uploads,
    }));
    app.use('/api/profile', profileRouter(db, testAuth));
    app.use('/api/friends', friendsRouter(db, testAuth));
    if (assistant) {
        const { readDb, ...options } = assistant;
        app.use('/api/assistant', assistantRouter(readDb, testAuth, { ...clock, ...options }));
    }
    app.use('/api', bookingsRouter(db, testAuth, clock));
    app.use('/api', marketplaceRouter(db, testAuth));
    app.use((error, req, res, next) => {
        res.status(error.statusCode || 500).json({ error: error.message });
    });

    const server = await new Promise((resolve) => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    // `as` is the signed-in user's email, or null for a signed-out visitor.
    function request(pathname, as, options = {}) {
        const headers = { 'content-type': 'application/json', ...options.headers };
        if (as) headers['x-test-user'] = as;
        return fetch(`${baseUrl}${pathname}`, { ...options, headers });
    }

    return {
        baseUrl,
        request,
        close: () => new Promise((resolve) => server.close(resolve)),
    };
}

// A published listing in closet 1 with one photo and two categories.
async function insertListing(db, {
    owner,
    title,
    rent = 'off',
    sale = 'off',
    status = 'published',
    salePrice = 40,
    rentPrice = 8,
}) {
    const { run } = require('../database');
    const result = await run(
        db,
        `INSERT INTO Post (
            closet_id, owner_id, title, description, item_condition, size,
            sale_price, rent_price_per_day, rent_visibility, sale_visibility,
            listing_status, prohibited_items_confirmed_at, updated_at
         ) VALUES (1, ?, ?, 'A test listing', 'good', 'Medium', ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [owner, title, salePrice, rentPrice, rent, sale, status],
    );
    await run(db, `INSERT OR IGNORE INTO Category (category_id, name) VALUES (1, 'Women''s'), (4, 'Tops')`);
    await run(db, `INSERT INTO Post_Image (post_id, image_url) VALUES (?, 'https://example.test/photo.jpg')`, [result.lastID]);
    await run(db, `INSERT INTO Post_Category (post_id, category_id) VALUES (?, 1), (?, 4)`, [result.lastID, result.lastID]);
    return result.lastID;
}

async function makeFriends(db, email, otherEmail) {
    const { run } = require('../database');
    await run(
        db,
        `INSERT INTO Friend_Request (sender_email, recipient_email, status, responded_at)
         VALUES (?, ?, 'accepted', CURRENT_TIMESTAMP)`,
        [email, otherEmail],
    );
}

module.exports.startTestApp = startTestApp;
module.exports.insertListing = insertListing;
module.exports.makeFriends = makeFriends;

// Asks to rent a listing at the price the renter would see, and returns the
// response. `request` is the app's (pathname, as, options) function.
async function sendRentalRequest(request, { postId, as, startDate, endDate, message }) {
    const { calendarDaysInclusive } = require('../dates');
    const { availability } = await (await request(`/api/listings/${postId}/availability`, as)).json();
    const days = calendarDaysInclusive(startDate, endDate);
    const total = availability
        ? days * availability.price_per_day + availability.cleaning_fee + availability.deposit_amount
        : 1;
    return request(`/api/listings/${postId}/rental-requests`, as, {
        method: 'POST',
        body: JSON.stringify({ startDate, endDate, total, message }),
    });
}

module.exports.sendRentalRequest = sendRentalRequest;
