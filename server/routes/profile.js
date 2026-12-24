var express = require("express");
const { all, run } = require('../database');
const { canViewListing, loadListingForViewer } = require('../access-policy');
const { attachImagesAndCategories, searchListings } = require('../listing-data');
const { idSchema, validate, z } = require('../validation');

const favoriteBody = z.object({ post_id: idSchema('Listing not found') });

// The price recorded on an order line, or the listing's current price on
// legacy rows without one.
const ORDER_PRICE_SQL = 'COALESCE(TL.unit_price, P.sale_price)';

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

module.exports = (db, { requireUser }) => {
    var router = express.Router();

    // GET the signed-in user's purchases. Rentals are on the Requests page
    // (routes/rentals.js).
    router.get("/order-history/purchased", ...requireUser, asyncRoute(async (req, res) => {
        const orders = await all(
            db,
            `SELECT TL.transaction_id, TL.post_id, P.title,
                    ${ORDER_PRICE_SQL} AS price,
                    T.purchased_date
             FROM Transactions T
             JOIN Transaction_Listing TL ON TL.transaction_id = T.transaction_id
             JOIN Post P ON P.post_id = TL.post_id
             WHERE T.email = ? AND T.status = 'purchased' AND TL.intent = 'purchase'
             ORDER BY T.purchased_date DESC, TL.transaction_id DESC, P.post_id`,
            [req.currentUser.email],
        );
        const images = await all(
            db,
            `SELECT post_id, image_url FROM Post_Image
             WHERE post_id IN (
                 SELECT TL.post_id FROM Transaction_Listing TL
                 JOIN Transactions T ON T.transaction_id = TL.transaction_id
                 WHERE T.email = ? AND T.status = 'purchased'
             )
             ORDER BY post_id, image_id`,
            [req.currentUser.email],
        );
        const imagesByPost = new Map();
        for (const image of images) {
            if (!imagesByPost.has(image.post_id)) imagesByPost.set(image.post_id, []);
            imagesByPost.get(image.post_id).push(image.image_url);
        }
        res.json({
            orders: orders.map((order) => ({
                ...order,
                images: imagesByPost.get(order.post_id) || [],
            })),
        });
    }));

    // GET what the signed-in user has sold and rented out. A rental's
    // `earned` is the rental and cleaning fees, without the deposit.
    router.get("/seller-history", ...requireUser, asyncRoute(async (req, res) => {
        const email = req.currentUser.email;
        const sales = await all(
            db,
            `SELECT 'purchase' AS intent, TL.transaction_id, P.post_id, P.title,
                    ${ORDER_PRICE_SQL} AS price,
                    T.purchased_date
             FROM Transaction_Listing TL
             JOIN Transactions T ON T.transaction_id = TL.transaction_id
             JOIN Post P ON P.post_id = TL.post_id
             WHERE T.status = 'purchased' AND TL.intent = 'purchase' AND P.owner_id = ?
             ORDER BY T.purchased_date DESC, P.post_id DESC`,
            [email],
        );
        const rentals = await all(
            db,
            `SELECT 'rental' AS intent, RR.rental_id, P.post_id, P.title,
                    RR.daily_rate AS price, RR.rental_days, RR.cleaning_fee,
                    ROUND(RR.total_amount - RR.deposit_amount, 2) AS earned,
                    RR.start_date AS rental_start_date, RR.end_date AS rental_end_date,
                    RR.status AS rental_status
             FROM Rental_Request RR
             JOIN Post P ON P.post_id = RR.post_id
             WHERE RR.seller_email = ? AND RR.status IN ('approved', 'completed')
             ORDER BY RR.start_date DESC, RR.rental_id DESC`,
            [email],
        );
        const orders = [...sales, ...rentals];
        await attachImagesAndCategories(db, orders);
        res.json({ orders: orders.map(({ categories: _categories, ...order }) => order) });
    }));

        // GET favorites the user can still see. A listing that has been
        // hidden from them (for example changed to friends only) drops out.
        router.get("/wishlist", ...requireUser, asyncRoute(async (req, res) => {
            const { listings } = await searchListings(db, req.currentUser.email, {
                filters: { favoritesOf: req.currentUser.email },
                limit: 500,
            });
            res.json({ wishlist: listings });
        }));

        // POST add to favorites. Hidden listings get the same 404 as missing ones.
        router.post("/wishlist", ...requireUser, validate({ body: favoriteBody }), asyncRoute(async (req, res) => {
            const email = req.currentUser.email;
            const postId = req.body.post_id;
            const listing = await loadListingForViewer(db, postId, email);
            if (!canViewListing(listing, listing?.viewer_relation)) {
                res.status(404).json({ error: 'Listing not found' });
                return;
            }
            if (listing.viewer_relation === 'owner') {
                res.status(409).json({ error: 'You cannot favorite your own listing' });
                return;
            }
            const result = await run(
                db,
                `INSERT OR IGNORE INTO Wishlist (email, post_id) VALUES (?, ?)`,
                [email, postId],
            );
            res.status(result.changes === 1 ? 201 : 200).json({
                success: true,
                message: 'Item added to favorites',
            });
        }));

        // DELETE from wishlist
        router.delete("/wishlist", ...requireUser, (req, res) => {
            const email = req.currentUser.email;
            const { post_id } = req.body;
            const query = `DELETE FROM Wishlist WHERE email = ? AND post_id = ?`;
            db.run(query, [email, post_id], function(err) {
                if (err) {
                    console.error(err.message);
                    res.status(500).json({ error: err.message });
                    return;
                }
                res.status(204).end();
            });
        });

    return router;
}
