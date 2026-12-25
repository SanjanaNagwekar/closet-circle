const express = require('express');
const { get, run, transaction } = require('../database');
const { addDays, today, toTimestamp } = require('../dates');
const { asyncRoute, httpError } = require('../http');
const { idSchema, validate, z } = require('../validation');
const { audienceIncludes, loadListingForViewer } = require('../access-policy');
const { cancellationTerms, expireRentalRequests, findConflict } = require('../booking');
const { listPublicRentals, loadPublicRental } = require('../rental-data');

// Rental_Request.status transitions, and who makes them:
//   pending  -> approved   owner
//   pending  -> declined   owner, or automatically when the dates are taken
//   pending  -> cancelled  renter
//   pending  -> expired    automatically after 24 hours (see booking.js)
//   approved -> cancelled  renter or owner, until the start date has passed
//   approved -> completed  owner
const TRANSITIONS = Object.freeze({
    approved: { roles: ['owner'], from: ['pending'] },
    declined: { roles: ['owner'], from: ['pending'] },
    cancelled: { roles: ['renter', 'owner'], from: ['pending', 'approved'] },
    completed: { roles: ['owner'], from: ['approved'] },
});

const statusParams = z.object({
    rentalId: idSchema('Invalid rental request'),
});
const statusBody = z.object({
    status: z.enum(['approved', 'declined', 'completed', 'cancelled'], {
        error: 'Invalid rental status',
    }),
});

function roleOf(rental, email) {
    if (rental?.seller_email === email) return 'owner';
    if (rental?.renter_email === email) return 'renter';
    return null;
}

function wrongStateMessage(rental, nextStatus) {
    if (rental.status === 'expired') return 'This request has expired';
    if (nextStatus === 'completed') return 'Only approved rentals can be completed';
    if (nextStatus === 'cancelled') return 'Only pending or accepted requests can be cancelled';
    return 'This request has already been decided';
}

// `options.now` lets tests pin the clock; production uses the real time.
module.exports = (db, { requireUser }, { now = () => new Date() } = {}) => {
    const router = express.Router();
    const todayDate = () => today({ now: now() });

    const listFor = (role) => asyncRoute(async (req, res) => {
        await expireRentalRequests(db, now());
        res.json({ rentals: await listPublicRentals(db, req.currentUser.email, role, now()) });
    });

    router.get('/buyer', ...requireUser, listFor('renter'));
    router.get('/seller', ...requireUser, listFor('owner'));

    // Accept a request, and decline the other pending requests that can no
    // longer happen. Returns how many were declined.
    async function approve(rental) {
        const listing = await loadListingForViewer(db, rental.post_id, rental.renter_email);
        if (rental.end_date < todayDate()) {
            throw httpError(409, 'These rental dates have already passed');
        }
        if (listing.sold) throw httpError(409, 'This item has been sold');
        // The renter must still be someone the rental reaches, for example
        // still a friend for a friends-only rental.
        if (!audienceIncludes(listing.rent_visibility, listing.viewer_relation)) {
            throw httpError(409, 'This listing is no longer offered to this renter');
        }
        const conflict = await findConflict(db, listing, rental.start_date, rental.end_date, todayDate());
        if (conflict) {
            throw httpError(409, conflict.kind === 'blackout'
                ? 'You blocked off some of these dates. Unblock them to accept this request.'
                : 'These dates conflict with an approved rental');
        }

        await setStatus(rental, 'approved', { decision_at: toTimestamp(now()) });
        // The item can only be with one renter at a time, and needs its
        // buffer days in between.
        const buffer = listing.buffer_days || 0;
        const declined = await run(
            db,
            `UPDATE Rental_Request
             SET status = 'declined', decision_at = ?, updated_at = ?
             WHERE post_id = ?
               AND status = 'pending'
               AND start_date <= ?
               AND end_date >= ?`,
            [
                toTimestamp(now()),
                toTimestamp(now()),
                rental.post_id,
                addDays(rental.end_date, buffer),
                addDays(rental.start_date, -buffer),
            ],
        );
        return declined.changes;
    }

    async function cancel(rental, role) {
        if (role === 'owner' && rental.status === 'pending') {
            throw httpError(409, 'Decline this request instead');
        }
        const terms = cancellationTerms(rental, role, { now: now(), todayDate: todayDate() });
        if (!terms.allowed) throw httpError(409, 'This rental has already started');
        await setStatus(rental, 'cancelled', {
            cancelled_by: role,
            late_cancellation: terms.late ? 1 : 0,
        });
    }

    async function complete(rental) {
        if (todayDate() < rental.start_date) throw httpError(409, 'This rental has not started yet');
        await setStatus(rental, 'completed', { completed_at: toTimestamp(now()) });
    }

    async function setStatus(rental, status, changes = {}) {
        const columns = { ...changes, updated_at: toTimestamp(now()) };
        const result = await run(
            db,
            `UPDATE Rental_Request
             SET status = ?, ${Object.keys(columns).map((column) => `${column} = ?`).join(', ')}
             WHERE rental_id = ? AND status = ?`,
            [status, ...Object.values(columns), rental.rental_id, rental.status],
        );
        if (result.changes !== 1) throw httpError(409, 'This request has already changed');
    }

    router.patch(
        '/:rentalId/status',
        ...requireUser,
        validate({ params: statusParams, body: statusBody }),
        asyncRoute(async (req, res) => {
            const { rentalId } = req.params;
            const { status: nextStatus } = req.body;
            await expireRentalRequests(db, now());

            const { role, autoDeclinedCount } = await transaction(db, async () => {
                const rental = await get(db, `SELECT * FROM Rental_Request WHERE rental_id = ?`, [rentalId]);
                const viewerRole = roleOf(rental, req.currentUser.email);
                const transition = TRANSITIONS[nextStatus];
                if (!viewerRole || !transition.roles.includes(viewerRole)) {
                    throw httpError(404, 'Rental request not found');
                }
                if (!transition.from.includes(rental.status)) {
                    throw httpError(409, wrongStateMessage(rental, nextStatus));
                }

                let declinedCount = 0;
                if (nextStatus === 'approved') declinedCount = await approve(rental);
                else if (nextStatus === 'declined') await setStatus(rental, 'declined', { decision_at: toTimestamp(now()) });
                else if (nextStatus === 'cancelled') await cancel(rental, viewerRole);
                else await complete(rental);
                return { role: viewerRole, autoDeclinedCount: declinedCount };
            });

            res.json({
                rental: await loadPublicRental(db, rentalId, role, now()),
                autoDeclinedCount,
            });
        }),
    );

    return router;
};
