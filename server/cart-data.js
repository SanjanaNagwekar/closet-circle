const { all, get, run } = require('./database');
const { canBuy, canViewListing } = require('./access-policy');
const { httpError } = require('./http');

// Cart reads and the rules for what can go in a cart. Used by the cart
// routes, and read-only by the rental assistant.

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

module.exports = { cartItems, hasApprovedRental, pendingCart, validateAvailableListing };
