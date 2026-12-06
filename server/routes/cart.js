const express = require('express');
const { all, exec, get, run } = require('../database');
const { calendarDaysInclusive, isCalendarDate, today } = require('../dates');
const { calendarDateSchema, idSchema, validate, z } = require('../validation');
const {
    canBuy,
    canRent,
    canViewListing,
    loadListingForViewer,
    removeUnreachableCartItems,
} = require('../access-policy');

const INVALID_CART_OPTION = 'Choose a valid listing and cart option';
const INVALID_DATES = 'Choose valid rental dates';
// Rentals cover at least two calendar days: one for pickup, one for drop-off.
const MIN_RENTAL_DAYS = 2;

const addItemSchema = z.object({
    postId: idSchema(INVALID_CART_OPTION),
    intent: z.enum(['purchase', 'rental'], { error: INVALID_CART_OPTION }).default('purchase'),
    startDate: calendarDateSchema(INVALID_DATES).optional(),
    endDate: calendarDateSchema(INVALID_DATES).optional(),
}).superRefine((body, context) => {
    if (body.intent === 'rental' && (!body.startDate || !body.endDate)) {
        context.addIssue({ code: 'custom', message: INVALID_DATES, path: ['startDate'] });
    }
});

const postIdParams = z.object({
    postId: idSchema('Cart item not found'),
});

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function httpError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

// `todayDate` is today's calendar date in the app timezone (see dates.js).
// The listing may set a longer minimum and a maximum; the app-wide minimum
// of two days always applies.
function parseRentalDates(startDate, endDate, todayDate, listing = {}) {
    if (!isCalendarDate(startDate) || !isCalendarDate(endDate)) {
        throw httpError(400, INVALID_DATES);
    }
    if (startDate < todayDate) throw httpError(400, 'Rental start date cannot be in the past');
    if (endDate < startDate) throw httpError(400, 'Rental end date must be on or after the start date');
    const days = calendarDaysInclusive(startDate, endDate);
    const minDays = Math.max(MIN_RENTAL_DAYS, listing.min_rental_days || MIN_RENTAL_DAYS);
    if (days < minDays) {
        throw httpError(400, minDays === MIN_RENTAL_DAYS
            ? `Rentals are at least ${MIN_RENTAL_DAYS} days, to allow for pickup and drop-off`
            : `This item can be rented for at least ${minDays} days`);
    }
    if (listing.max_rental_days && days > listing.max_rental_days) {
        throw httpError(400, `This item can be rented for at most ${listing.max_rental_days} days`);
    }
    return { startDate, endDate };
}

async function hasApprovedConflict(db, postId, startDate, endDate) {
    return get(
        db,
        `SELECT rental_id
         FROM Rental_Request
         WHERE post_id = ?
           AND status = 'approved'
           AND start_date <= ?
           AND end_date >= ?
         LIMIT 1`,
        [postId, endDate, startDate],
    );
}

async function hasApprovedRental(db, postId) {
    return get(
        db,
        `SELECT rental_id
         FROM Rental_Request
         WHERE post_id = ? AND status = 'approved'
         LIMIT 1`,
        [postId],
    );
}

async function pendingCart(db, email, create = false) {
    const existing = await get(
        db,
        `SELECT transaction_id FROM Transactions
         WHERE email = ? AND status = 'pending'`,
        [email],
    );
    if (existing || !create) return existing;

    try {
        const result = await run(
            db,
            `INSERT INTO Transactions (email, status) VALUES (?, 'pending')`,
            [email],
        );
        return { transaction_id: result.lastID };
    } catch (error) {
        if (error.code !== 'SQLITE_CONSTRAINT') throw error;
        return get(
            db,
            `SELECT transaction_id FROM Transactions
             WHERE email = ? AND status = 'pending'`,
            [email],
        );
    }
}

async function cartItems(db, transactionId) {
    if (!transactionId) return [];

    const items = await all(
        db,
        `SELECT P.post_id, P.owner_id, P.title, P.description, P.item_condition,
                P.size, P.listing_status,
                TL.intent, TL.rental_start_date, TL.rental_end_date,
                COALESCE(
                    TL.unit_price,
                    CASE WHEN TL.intent = 'rental' THEN P.rent_price_per_day ELSE P.sale_price END
                ) AS price
         FROM Transaction_Listing TL
         JOIN Post P ON P.post_id = TL.post_id
         WHERE TL.transaction_id = ?
         ORDER BY P.title`,
        [transactionId],
    );

    await Promise.all(items.map(async (item) => {
        const images = await all(
            db,
            `SELECT image_url FROM Post_Image WHERE post_id = ? ORDER BY image_id`,
            [item.post_id],
        );
        item.images = images.map((image) => image.image_url);
    }));
    return items;
}

// The shopper must be allowed to rent or buy the listing under the access
// policy. Listings hidden from them get the same 404 as missing ones.
function validateAvailableListing(listing, intent) {
    const relation = listing?.viewer_relation;
    if (!canViewListing(listing, relation) || (relation !== 'owner' && listing.listing_status !== 'published')) {
        throw httpError(404, 'This listing is no longer available');
    }
    if (relation === 'owner') {
        throw httpError(400, 'You cannot add your own listing to your cart');
    }
    if (intent === 'purchase' && listing.sold) {
        throw httpError(409, 'This item has already been sold');
    }
    if (intent === 'purchase' && !canBuy(listing, relation)) {
        throw httpError(409, 'This listing is not available for purchase');
    }
    if (intent === 'rental' && !canRent(listing, relation)) {
        throw httpError(409, 'This listing is not available for rent');
    }
}

// `options.now` lets tests pin the clock; production uses the real time.
module.exports = (db, { requireUser }, { now = () => new Date() } = {}) => {
    const router = express.Router();
    const todayDate = () => today({ now: now() });

    router.get('/', ...requireUser, asyncRoute(async (req, res) => {
        const cart = await pendingCart(db, req.currentUser.email);
        const items = await cartItems(db, cart?.transaction_id);
        // Items hidden from the shopper since they were added are not shown.
        const visible = [];
        for (const item of items) {
            const listing = await loadListingForViewer(db, item.post_id, req.currentUser.email);
            if (canViewListing(listing, listing?.viewer_relation)) visible.push(item);
        }
        res.json({
            cart: visible.map(({ owner_id: _ownerId, ...item }) => item),
        });
    }));

    router.post('/items', ...requireUser, validate({ body: addItemSchema }), asyncRoute(async (req, res) => {
        const { postId, intent } = req.body;

        await exec(db, 'BEGIN IMMEDIATE;');
        try {
            const listing = await loadListingForViewer(db, postId, req.currentUser.email);
            validateAvailableListing(listing, intent);
            if (intent === 'purchase' && await hasApprovedRental(db, postId)) {
                throw httpError(409, 'This item is currently committed to a rental');
            }
            const rentalDates = intent === 'rental'
                ? parseRentalDates(req.body.startDate, req.body.endDate, todayDate(), listing)
                : { startDate: null, endDate: null };
            if (
                intent === 'rental'
                && await hasApprovedConflict(
                    db,
                    postId,
                    rentalDates.startDate,
                    rentalDates.endDate,
                )
            ) {
                throw httpError(409, 'This item is already booked for those dates');
            }
            const cart = await pendingCart(db, req.currentUser.email, true);
            await run(
                db,
                `INSERT INTO Transaction_Listing (
                    transaction_id, post_id, intent, unit_price,
                    rental_start_date, rental_end_date
                 ) VALUES (?, ?, ?, ?, ?, ?)
                 ON CONFLICT(transaction_id, post_id)
                 DO UPDATE SET intent = excluded.intent,
                               unit_price = excluded.unit_price,
                               rental_start_date = excluded.rental_start_date,
                               rental_end_date = excluded.rental_end_date`,
                [
                    cart.transaction_id,
                    postId,
                    intent,
                    intent === 'rental' ? listing.rent_price_per_day : listing.sale_price,
                    rentalDates.startDate,
                    rentalDates.endDate,
                ],
            );
            await exec(db, 'COMMIT;');
            res.status(201).json({
                message: intent === 'rental' ? 'Rental request added to cart' : 'Item added to cart',
            });
        } catch (error) {
            await exec(db, 'ROLLBACK;');
            throw error;
        }
    }));

    router.delete('/items/:postId', ...requireUser, validate({ params: postIdParams }), asyncRoute(async (req, res) => {
        const { postId } = req.params;
        const cart = await pendingCart(db, req.currentUser.email);
        if (!cart) {
            throw httpError(404, 'Cart item not found');
        }

        const result = await run(
            db,
            `DELETE FROM Transaction_Listing
             WHERE transaction_id = ? AND post_id = ?`,
            [cart.transaction_id, postId],
        );
        if (result.changes === 0) throw httpError(404, 'Cart item not found');
        res.status(204).end();
    }));

    router.post('/checkout', ...requireUser, asyncRoute(async (req, res) => {
        await exec(db, 'BEGIN IMMEDIATE;');
        try {
            const cart = await pendingCart(db, req.currentUser.email);
            // Items the shopper can no longer rent or buy (for example a
            // listing changed to friends only) are removed, and the shopper
            // is asked to review the cart before paying.
            const removedCount = await removeUnreachableCartItems(db, {
                shopperEmail: req.currentUser.email,
            });
            if (removedCount > 0) {
                await exec(db, 'COMMIT;');
                res.status(409).json({
                    error: 'Some items in your cart are no longer available and were removed. Review your cart and try again.',
                    removedCount,
                });
                return;
            }
            const items = await cartItems(db, cart?.transaction_id);
            if (!cart || items.length === 0) throw httpError(400, 'Your cart is empty');
            const checkoutDate = todayDate();

            for (const item of items) {
                const listing = await loadListingForViewer(db, item.post_id, req.currentUser.email);
                validateAvailableListing(listing, item.intent);
                if (item.price === null || item.price <= 0) {
                    throw httpError(409, `${item.title} no longer has a valid price`);
                }
                if (item.intent === 'purchase' && await hasApprovedRental(db, item.post_id)) {
                    throw httpError(409, `${item.title} is currently committed to a rental`);
                }
                if (item.intent === 'rental') {
                    const rentalDates = parseRentalDates(
                        item.rental_start_date,
                        item.rental_end_date,
                        checkoutDate,
                        listing,
                    );
                    if (await hasApprovedConflict(
                        db,
                        item.post_id,
                        rentalDates.startDate,
                        rentalDates.endDate,
                    )) {
                        throw httpError(409, `${item.title} is already booked for those dates`);
                    }
                }
            }

            const purchaseIds = items
                .filter((item) => item.intent === 'purchase')
                .map((item) => item.post_id);
            if (purchaseIds.length > 0) {
                const placeholders = purchaseIds.map(() => '?').join(', ');
                await run(
                    db,
                    `UPDATE Post
                     SET listing_status = 'archived', updated_at = CURRENT_TIMESTAMP
                     WHERE post_id IN (${placeholders})`,
                    purchaseIds,
                );
                await run(
                    db,
                    `UPDATE Rental_Request
                     SET status = 'declined', decision_at = CURRENT_TIMESTAMP,
                         updated_at = CURRENT_TIMESTAMP
                     WHERE status = 'pending'
                       AND post_id IN (${placeholders})`,
                    purchaseIds,
                );
            }

            const rentalItems = items.filter((item) => item.intent === 'rental');
            const purchaseCount = items.length - rentalItems.length;
            for (const item of rentalItems) {
                await run(
                    db,
                    `INSERT INTO Rental_Request (
                        transaction_id, post_id, renter_email, seller_email,
                        start_date, end_date, daily_rate
                     ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
                    [
                        cart.transaction_id,
                        item.post_id,
                        req.currentUser.email,
                        item.owner_id,
                        item.rental_start_date,
                        item.rental_end_date,
                        item.price,
                    ],
                );
            }

            const checkout = await run(
                db,
                `UPDATE Transactions
                 SET status = 'purchased'
                 WHERE transaction_id = ? AND email = ? AND status = 'pending'`,
                [cart.transaction_id, req.currentUser.email],
            );
            if (checkout.changes !== 1) {
                throw httpError(409, 'Your cart changed before checkout. Please try again');
            }
            await exec(db, 'COMMIT;');
            const message = purchaseCount > 0 && rentalItems.length > 0
                ? 'Order placed and rental requests submitted'
                : rentalItems.length > 0
                    ? 'Rental request submitted'
                    : 'Order placed successfully';
            res.json({
                message,
                orderId: cart.transaction_id,
                itemCount: items.length,
                purchaseCount,
                rentalRequestCount: rentalItems.length,
            });
        } catch (error) {
            await exec(db, 'ROLLBACK;');
            throw error;
        }
    }));

    return router;
};
