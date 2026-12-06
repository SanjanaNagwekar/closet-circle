var express = require("express");
const { all, run } = require('../database');
const { canViewListing, loadListingForViewer } = require('../access-policy');
const { searchListings } = require('../listing-data');
const { idSchema, validate, z } = require('../validation');

const favoriteBody = z.object({ post_id: idSchema('Listing not found') });

// The price recorded on an order line, or the listing's current price for
// that intent on legacy rows without one.
const ORDER_PRICE_SQL = `COALESCE(
    TL.unit_price,
    CASE WHEN TL.intent = 'rental' THEN P.rent_price_per_day ELSE P.sale_price END
)`;

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

module.exports = (db, { requireUser }) => {
    var router = express.Router();

    // GET the signed-in user's checked-out orders: purchases, plus rental
    // requests with their current status (pending, approved, declined,
    // cancelled, completed) so the page can group them correctly.
    router.get("/order-history/purchased", ...requireUser, asyncRoute(async (req, res) => {
        const orders = await all(
            db,
            `SELECT TL.transaction_id, TL.post_id, P.title,
                    ${ORDER_PRICE_SQL} AS price,
                    TL.intent, TL.rental_start_date, TL.rental_end_date,
                    T.purchased_date,
                    RR.rental_id, RR.status AS rental_status
             FROM Transactions T
             JOIN Transaction_Listing TL ON TL.transaction_id = T.transaction_id
             JOIN Post P ON P.post_id = TL.post_id
             LEFT JOIN Rental_Request RR
                    ON RR.transaction_id = TL.transaction_id
                   AND RR.post_id = TL.post_id
                   AND RR.renter_email = T.email
             WHERE T.email = ? AND T.status = 'purchased'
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

    // GET seller transaction history for the authenticated seller
    router.get("/seller-history", ...requireUser, (req, res) => {
        const email = req.currentUser.email;
        const queryOrders = `
            SELECT
                P.post_id,
                P.title,
                ${ORDER_PRICE_SQL} AS price,
                TL.intent,
                TL.rental_start_date,
                TL.rental_end_date,
                T.purchased_date,
                TL.transaction_id,
                RR.rental_id,
                RR.status AS rental_status
            FROM Transaction_Listing TL
            JOIN Transactions T ON T.transaction_id = TL.transaction_id
            JOIN Post P ON P.post_id = TL.post_id
            LEFT JOIN Rental_Request RR
                   ON RR.transaction_id = TL.transaction_id
                  AND RR.post_id = TL.post_id
            WHERE T.status = 'purchased'
              AND P.owner_id = ?
            ORDER BY T.purchased_date DESC, P.post_id DESC`;
        const queryPostImages = `
            SELECT post_id, image_url
            FROM Post_Image
            WHERE post_id IN (
                SELECT TL.post_id
                FROM Transaction_Listing TL
                JOIN Transactions T ON T.transaction_id = TL.transaction_id
                JOIN Post P ON P.post_id = TL.post_id
                WHERE T.status = 'purchased' AND P.owner_id = ?
            )
            ORDER BY post_id`;

        db.all(queryOrders, [email], (ordersError, orders) => {
            if (ordersError) {
                console.error(ordersError.message);
                res.status(500).json({ error: 'Could not load seller history' });
                return;
            }

            if (orders.length === 0) {
                res.json({ orders: [] });
                return;
            }

            db.all(queryPostImages, [email], (imagesError, images) => {
                if (imagesError) {
                    console.error(imagesError.message);
                    res.status(500).json({ error: 'Could not load seller history images' });
                    return;
                }

                const imagesByPost = images.reduce((result, image) => {
                    if (!result[image.post_id]) result[image.post_id] = [];
                    result[image.post_id].push(image.image_url);
                    return result;
                }, {});

                res.json({
                    orders: orders.map((order) => ({
                        ...order,
                        images: imagesByPost[order.post_id] || [],
                    })),
                });
            });
        });
    });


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
