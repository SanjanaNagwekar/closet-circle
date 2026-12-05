var express = require("express");
const { all, run } = require('../database');
const {
    AVAILABLE_LISTING,
    attachImagesAndCategories,
    findUserByPublicId,
    listPublicPosts,
    toLister,
    toPublicPerson,
} = require('../public-data');

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function httpError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

async function requireUserByPublicId(db, publicId) {
    const user = await findUserByPublicId(db, publicId);
    if (!user) throw httpError(404, 'User not found');
    return user;
}

module.exports = (db, { requireUser }) => {
    var router = express.Router();

    // GET published posts for a public profile
    router.get("/posts", asyncRoute(async (req, res) => {
        const owner = await requireUserByPublicId(db, req.query.user);
        res.json({ posts: await listPublicPosts(db, { ownerPublicId: owner.public_id }) });
    }));

    // GET the profiles the signed-in user follows
    router.get("/friends", ...requireUser, asyncRoute(async (req, res) => {
        const friends = await all(
            db,
            `SELECT U.public_id, U.first_name, U.last_name
             FROM Friend F
             JOIN User U ON U.email = F.friend_id
             WHERE F.email = ?
             ORDER BY U.first_name, U.last_name`,
            [req.currentUser.email],
        );
        res.json({ friends: friends.map(toPublicPerson) });
    }));

    // POST follow a profile
    router.post("/add-friend", ...requireUser, asyncRoute(async (req, res) => {
        const friend = await requireUserByPublicId(db, req.body.user);
        if (friend.email === req.currentUser.email) {
            throw httpError(400, 'You cannot follow yourself');
        }
        await run(
            db,
            `INSERT OR IGNORE INTO Friend (email, friend_id) VALUES (?, ?)`,
            [req.currentUser.email, friend.email],
        );
        res.json({ success: true });
    }));

    // GET followers of a public profile
    router.get("/followers", asyncRoute(async (req, res) => {
        const profile = await requireUserByPublicId(db, req.query.user);
        const followers = await all(
            db,
            `SELECT U.public_id, U.first_name, U.last_name
             FROM Friend F
             JOIN User U ON U.email = F.email
             WHERE F.friend_id = ?
             ORDER BY U.first_name, U.last_name`,
            [profile.email],
        );
        res.json({ followers: followers.map(toPublicPerson) });
    }));

    // DELETE unfollow a profile
    router.delete("/remove-friend", ...requireUser, asyncRoute(async (req, res) => {
        const friend = await requireUserByPublicId(db, req.body.user);
        await run(
            db,
            `DELETE FROM Friend WHERE email = ? AND friend_id = ?`,
            [req.currentUser.email, friend.email],
        );
        res.json({ success: true, message: "Friend unfollowed" });
    }));


    // GET the signed-in user's checked-out orders: purchases, plus rental
    // requests with their current status (pending, approved, declined,
    // cancelled, completed) so the page can group them correctly.
    router.get("/order-history/purchased", ...requireUser, asyncRoute(async (req, res) => {
        const orders = await all(
            db,
            `SELECT TL.transaction_id, TL.post_id, P.title, P.sflag, P.bflag,
                    COALESCE(TL.unit_price, P.price) AS price,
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
                COALESCE(TL.unit_price, P.price) AS price,
                P.sflag,
                P.bflag,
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


        // GET wishlist/favorite items
        router.get("/wishlist", ...requireUser, asyncRoute(async (req, res) => {
            const rows = await all(
                db,
                `SELECT Post.*,
                        Lister.public_id AS lister_public_id,
                        Lister.first_name AS lister_first_name,
                        Lister.last_name AS lister_last_name
                 FROM Wishlist W
                 JOIN Post ON Post.post_id = W.post_id
                 LEFT JOIN User Lister ON Lister.email = Post.owner_id
                 WHERE W.email = ?
                   AND ${AVAILABLE_LISTING}
                 ORDER BY Post.post_id`,
                [req.currentUser.email],
            );
            const wishlist = rows.map(({
                owner_id: _ownerId,
                lister_public_id: listerPublicId,
                lister_first_name: firstName,
                lister_last_name: lastName,
                ...post
            }) => {
                const lister = toLister(listerPublicId, firstName, lastName);
                return {
                    ...post,
                    first_name: firstName,
                    last_name: lastName,
                    username: lister.username,
                    lister,
                };
            });
            res.json({ wishlist: await attachImagesAndCategories(db, wishlist) });
        }));


        // POST add to wishlist
        router.post("/wishlist", ...requireUser, (req, res) => {
            const email = req.currentUser.email;
            const postId = Number(req.body.post_id);
            const availableListing = `
                SELECT post_id
                FROM Post
                WHERE post_id = ?
                  AND owner_id <> ?
                  AND listing_status = 'published'
                  AND NOT EXISTS (
                      SELECT 1
                      FROM Transaction_Listing SoldListing
                      JOIN Transactions SoldTransaction USING (transaction_id)
                      WHERE SoldListing.post_id = Post.post_id
                        AND SoldListing.intent = 'purchase'
                        AND SoldTransaction.status = 'purchased'
                  )`;
            db.get(availableListing, [postId, email], (findError, listing) => {
                if (findError) {
                    res.status(500).json({ error: 'Failed to add favorite' });
                    return;
                }
                if (!listing) {
                    res.status(409).json({ error: 'This listing cannot be added to favorites' });
                    return;
                }

                db.run(
                    `INSERT OR IGNORE INTO Wishlist (email, post_id) VALUES (?, ?)`,
                    [email, postId],
                    function onInsert(insertError) {
                        if (insertError) {
                            console.error(insertError.message);
                            res.status(500).json({ error: 'Failed to add favorite' });
                            return;
                        }
                        res.status(this.changes === 1 ? 201 : 200).json({
                            success: true,
                            message: 'Item added to favorites',
                        });
                    },
                );
            });
        });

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
