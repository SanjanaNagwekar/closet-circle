const express = require('express');
const { all, get, run, transaction } = require('../database');
const { asyncRoute, httpError } = require('../http');
const { idSchema, validate, z } = require('../validation');
const {
    canBuy,
    canViewListing,
    loadListingForViewer,
    removeUnreachableCartItems,
} = require('../access-policy');

// The cart holds things to buy. Rentals are requested from the item page
// (routes/bookings.js).

const INVALID_CART_OPTION = 'Choose a valid listing and cart option';

const addItemSchema = z.object({
    postId: idSchema(INVALID_CART_OPTION),
    intent: z.literal('purchase', { error: 'Rentals are requested from the item page' }).default('purchase'),
});

const postIdParams = z.object({
    postId: idSchema('Cart item not found'),
});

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
                COALESCE(TL.unit_price, P.sale_price) AS price
         FROM Transaction_Listing TL
         JOIN Post P ON P.post_id = TL.post_id
         WHERE TL.transaction_id = ? AND TL.intent = 'purchase'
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

// The shopper must be allowed to buy the listing under the access policy.
// Listings hidden from them get the same 404 as missing ones.
function validateAvailableListing(listing) {
    const relation = listing?.viewer_relation;
    if (!canViewListing(listing, relation) || (relation !== 'owner' && listing.listing_status !== 'published')) {
        throw httpError(404, 'This listing is no longer available');
    }
    if (relation === 'owner') {
        throw httpError(400, 'You cannot add your own listing to your cart');
    }
    if (listing.sold) {
        throw httpError(409, 'This item has already been sold');
    }
    if (!canBuy(listing, relation)) {
        throw httpError(409, 'This listing is not available for purchase');
    }
}

module.exports = (db, { requireUser }) => {
    const router = express.Router();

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
        const { postId } = req.body;

        await transaction(db, async () => {
            const listing = await loadListingForViewer(db, postId, req.currentUser.email);
            validateAvailableListing(listing);
            if (await hasApprovedRental(db, postId)) {
                throw httpError(409, 'This item is currently committed to a rental');
            }
            const cart = await pendingCart(db, req.currentUser.email, true);
            await run(
                db,
                `INSERT INTO Transaction_Listing (transaction_id, post_id, intent, unit_price)
                 VALUES (?, ?, 'purchase', ?)
                 ON CONFLICT(transaction_id, post_id)
                 DO UPDATE SET intent = excluded.intent, unit_price = excluded.unit_price`,
                [cart.transaction_id, postId, listing.sale_price],
            );
        });
        res.status(201).json({ message: 'Item added to cart' });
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
        const order = await transaction(db, async () => {
            const cart = await pendingCart(db, req.currentUser.email);
            // Items the shopper can no longer buy (for example a listing
            // changed to friends only) are removed, and the shopper is asked
            // to review the cart before paying.
            const removedCount = await removeUnreachableCartItems(db, {
                shopperEmail: req.currentUser.email,
            });
            if (removedCount > 0) return { removedCount };

            const items = await cartItems(db, cart?.transaction_id);
            if (!cart || items.length === 0) throw httpError(400, 'Your cart is empty');

            for (const item of items) {
                const listing = await loadListingForViewer(db, item.post_id, req.currentUser.email);
                validateAvailableListing(listing);
                if (item.price === null || item.price <= 0) {
                    throw httpError(409, `${item.title} no longer has a valid price`);
                }
                if (await hasApprovedRental(db, item.post_id)) {
                    throw httpError(409, `${item.title} is currently committed to a rental`);
                }
            }

            const postIds = items.map((item) => item.post_id);
            const placeholders = postIds.map(() => '?').join(', ');
            await run(
                db,
                `UPDATE Post
                 SET listing_status = 'archived', updated_at = CURRENT_TIMESTAMP
                 WHERE post_id IN (${placeholders})`,
                postIds,
            );
            await run(
                db,
                `UPDATE Rental_Request
                 SET status = 'declined', decision_at = CURRENT_TIMESTAMP,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE status = 'pending'
                   AND post_id IN (${placeholders})`,
                postIds,
            );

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
            return { orderId: cart.transaction_id, itemCount: items.length };
        });

        if (order.removedCount) {
            res.status(409).json({
                error: 'Some items in your cart are no longer available and were removed. Review your cart and try again.',
                removedCount: order.removedCount,
            });
            return;
        }
        res.json({ message: 'Order placed successfully', ...order });
    }));

    return router;
};
