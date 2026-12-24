const express = require('express');
const { all, get, run, transaction } = require('../database');
const { canRent, canSeeRent, canViewListing, loadListingForViewer } = require('../access-policy');
const {
    assertRentalDates,
    blockedRanges,
    expireRentalRequests,
    expiryFrom,
    findConflict,
    isSamePrice,
    quoteRental,
    rentalLimits,
} = require('../booking');
const { today, toTimestamp } = require('../dates');
const { asyncRoute, httpError } = require('../http');
const { loadPublicRental } = require('../rental-data');
const { calendarDateSchema, idSchema, validate, z } = require('../validation');

// Booking: when a listing is free, asking to rent it, and the owner's
// calendar. Deciding on a request is in routes/rentals.js.

const NOT_FOUND = 'Listing not found';
const INVALID_DATES = 'Choose valid rental dates';
const INVALID_BLACKOUT = 'Choose valid dates to block off';

const listingParams = z.object({ postId: idSchema(NOT_FOUND) });
const requestBody = z.object({
    startDate: calendarDateSchema(INVALID_DATES),
    endDate: calendarDateSchema(INVALID_DATES),
    // The total the renter saw. The server works out its own.
    total: z.number({ error: 'Reload the page to see the price, then try again' }),
    message: z.string().trim().max(500, { error: 'Messages can be up to 500 characters' }).optional(),
});
const blackoutBody = z.object({
    startDate: calendarDateSchema(INVALID_BLACKOUT),
    endDate: calendarDateSchema(INVALID_BLACKOUT),
}).refine((body) => body.endDate >= body.startDate, {
    error: 'The last day must be on or after the first day',
});
const blackoutParams = z.object({
    postId: idSchema(NOT_FOUND),
    blackoutId: idSchema('Blocked dates not found'),
});

// `options.now` lets tests pin the clock; production uses the real time.
module.exports = (db, { requireUser, optionalUser = [] }, { now = () => new Date() } = {}) => {
    const router = express.Router();
    const todayDate = () => today({ now: now() });

    // What a renter needs to choose dates. Follows the same visibility rules
    // as the listing, and never says who booked or why a day is taken.
    router.get(
        '/listings/:postId/availability',
        ...optionalUser,
        validate({ params: listingParams }),
        asyncRoute(async (req, res) => {
            const listing = await loadListingForViewer(db, req.params.postId, req.currentUser?.email);
            if (!listing || !canSeeRent(listing, listing.viewer_relation)) throw httpError(404, NOT_FOUND);

            const { minDays, maxDays } = rentalLimits(listing);
            const offered = !listing.sold && listing.rent_price_per_day > 0;
            res.json({
                availability: {
                    today: todayDate(),
                    can_request: canRent(listing, listing.viewer_relation),
                    min_rental_days: minDays,
                    max_rental_days: maxDays,
                    price_per_day: listing.rent_price_per_day,
                    cleaning_fee: listing.cleaning_fee || 0,
                    deposit_amount: listing.deposit_amount || 0,
                    blocked: offered ? await blockedRanges(db, listing, todayDate()) : [],
                },
            });
        }),
    );

    // Ask to rent. The owner has 24 hours to answer.
    router.post(
        '/listings/:postId/rental-requests',
        ...requireUser,
        validate({ params: listingParams, body: requestBody }),
        asyncRoute(async (req, res) => {
            const email = req.currentUser.email;
            const { postId } = req.params;
            const { startDate, endDate, total, message } = req.body;
            await expireRentalRequests(db, now());

            const outcome = await transaction(db, async () => {
                const account = await get(db, `SELECT email FROM User WHERE email = ?`, [email]);
                if (!account) throw httpError(409, 'Complete your profile before renting');

                const listing = await loadListingForViewer(db, postId, email);
                const relation = listing?.viewer_relation;
                if (!canViewListing(listing, relation)) throw httpError(404, NOT_FOUND);
                if (relation === 'owner') throw httpError(400, 'You cannot rent your own listing');
                if (!canRent(listing, relation)) throw httpError(409, 'This listing is not available for rent');

                assertRentalDates(listing, startDate, endDate, todayDate());
                if (await findConflict(db, listing, startDate, endDate, todayDate())) {
                    throw httpError(409, 'Those dates are not available');
                }
                const duplicate = await get(
                    db,
                    `SELECT rental_id FROM Rental_Request
                     WHERE post_id = ? AND renter_email = ? AND status = 'pending'
                       AND start_date <= ? AND end_date >= ?
                     LIMIT 1`,
                    [postId, email, endDate, startDate],
                );
                if (duplicate) throw httpError(409, 'You already have a pending request for those dates');

                const quote = quoteRental(listing, startDate, endDate);
                // The owner may have changed the price since the page loaded.
                if (!isSamePrice(total, quote.total)) return { quote };

                const created = now();
                const result = await run(
                    db,
                    `INSERT INTO Rental_Request (
                        post_id, renter_email, seller_email, start_date, end_date,
                        rental_days, daily_rate, cleaning_fee, deposit_amount, total_amount,
                        message, expires_at, created_at, updated_at
                     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        postId,
                        email,
                        listing.owner_id,
                        startDate,
                        endDate,
                        quote.days,
                        quote.daily_rate,
                        quote.cleaning_fee,
                        quote.deposit_amount,
                        quote.total,
                        message || null,
                        toTimestamp(expiryFrom(created)),
                        toTimestamp(created),
                        toTimestamp(created),
                    ],
                );
                return { rentalId: result.lastID };
            });

            if (outcome.quote) {
                res.status(409).json({
                    error: 'The price of this rental has changed. Review the new total and try again.',
                    quote: outcome.quote,
                });
                return;
            }
            res.status(201).json({
                rental: await loadPublicRental(db, outcome.rentalId, 'renter', now()),
            });
        }),
    );

    // A listing only its owner can manage. Anyone else gets the same 404 as
    // for a listing that does not exist.
    async function loadOwnListing(postId, email) {
        const listing = await loadListingForViewer(db, postId, email);
        if (listing?.viewer_relation !== 'owner') throw httpError(404, NOT_FOUND);
        return listing;
    }

    function listBlackouts(postId) {
        return all(
            db,
            `SELECT blackout_id, start_date, end_date
             FROM Owner_Blackout
             WHERE post_id = ? AND end_date >= ?
             ORDER BY start_date`,
            [postId, todayDate()],
        );
    }

    // The owner's calendar: who has the item when, who is asking, and the
    // dates the owner blocked off.
    router.get(
        '/profile/listings/:postId/calendar',
        ...requireUser,
        validate({ params: listingParams }),
        asyncRoute(async (req, res) => {
            await expireRentalRequests(db, now());
            const listing = await loadOwnListing(req.params.postId, req.currentUser.email);
            const [image, bookings, blackouts] = await Promise.all([
                get(db, `SELECT image_url FROM Post_Image WHERE post_id = ? ORDER BY image_id LIMIT 1`, [listing.post_id]),
                all(
                    db,
                    `SELECT RR.rental_id, RR.status, RR.start_date, RR.end_date, RR.total_amount,
                            Renter.first_name AS renter_first_name,
                            Renter.last_name AS renter_last_name
                     FROM Rental_Request RR
                     JOIN User Renter ON Renter.email = RR.renter_email
                     WHERE RR.post_id = ?
                       AND (RR.status = 'approved' OR (RR.status = 'pending' AND RR.end_date >= ?))
                     ORDER BY RR.start_date`,
                    [listing.post_id, todayDate()],
                ),
                listBlackouts(listing.post_id),
            ]);
            res.json({
                calendar: {
                    today: todayDate(),
                    listing: {
                        post_id: listing.post_id,
                        title: listing.title,
                        image: image?.image_url ?? null,
                        rent_visibility: listing.rent_visibility,
                        listing_status: listing.listing_status,
                        sold: listing.sold === 1,
                        buffer_days: listing.buffer_days,
                    },
                    bookings,
                    blackouts,
                },
            });
        }),
    );

    router.get(
        '/profile/listings/:postId/blackouts',
        ...requireUser,
        validate({ params: listingParams }),
        asyncRoute(async (req, res) => {
            const listing = await loadOwnListing(req.params.postId, req.currentUser.email);
            res.json({ blackouts: await listBlackouts(listing.post_id) });
        }),
    );

    // Block off dates. Accepted rentals are commitments, so they cannot be
    // blocked over. Pending requests are left for the owner to answer.
    router.post(
        '/profile/listings/:postId/blackouts',
        ...requireUser,
        validate({ params: listingParams, body: blackoutBody }),
        asyncRoute(async (req, res) => {
            const { startDate, endDate } = req.body;
            await expireRentalRequests(db, now());
            const blackout = await transaction(db, async () => {
                const listing = await loadOwnListing(req.params.postId, req.currentUser.email);
                if (startDate < todayDate()) throw httpError(400, 'Choose dates from today onwards');
                const rental = await get(
                    db,
                    `SELECT rental_id FROM Rental_Request
                     WHERE post_id = ? AND status = 'approved' AND start_date <= ? AND end_date >= ?
                     LIMIT 1`,
                    [listing.post_id, endDate, startDate],
                );
                if (rental) throw httpError(409, 'You have an accepted rental on some of those dates');
                const blocked = await get(
                    db,
                    `SELECT blackout_id FROM Owner_Blackout
                     WHERE post_id = ? AND start_date <= ? AND end_date >= ?
                     LIMIT 1`,
                    [listing.post_id, endDate, startDate],
                );
                if (blocked) throw httpError(409, 'Some of those dates are already blocked off');

                const result = await run(
                    db,
                    `INSERT INTO Owner_Blackout (post_id, start_date, end_date) VALUES (?, ?, ?)`,
                    [listing.post_id, startDate, endDate],
                );
                const pending = await get(
                    db,
                    `SELECT COUNT(*) AS count FROM Rental_Request
                     WHERE post_id = ? AND status = 'pending' AND start_date <= ? AND end_date >= ?`,
                    [listing.post_id, endDate, startDate],
                );
                return {
                    blackout: { blackout_id: result.lastID, start_date: startDate, end_date: endDate },
                    pendingRequestCount: pending.count,
                };
            });
            res.status(201).json(blackout);
        }),
    );

    router.delete(
        '/profile/listings/:postId/blackouts/:blackoutId',
        ...requireUser,
        validate({ params: blackoutParams }),
        asyncRoute(async (req, res) => {
            await transaction(db, async () => {
                const listing = await loadOwnListing(req.params.postId, req.currentUser.email);
                const result = await run(
                    db,
                    `DELETE FROM Owner_Blackout WHERE blackout_id = ? AND post_id = ?`,
                    [req.params.blackoutId, listing.post_id],
                );
                if (result.changes === 0) throw httpError(404, 'Blocked dates not found');
            });
            res.status(204).end();
        }),
    );

    return router;
};
