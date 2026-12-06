const express = require('express');
const { all, exec, get, run } = require('../database');
const {
    declineUnreachableRentalRequests,
    removeUnreachableCartItems,
} = require('../access-policy');
const { findUserByPublicId, toPublicPerson } = require('../public-data');
const { idSchema, validate, z } = require('../validation');

// Mutual friends. A friendship exists only once the other person accepts a
// request; following someone is not a thing any more.
//
// Friend_Request.status transitions:
//   pending  -> accepted   (recipient accepts)
//   pending  -> declined   (recipient declines)
//   pending  -> cancelled  (sender cancels)
//   accepted -> removed    (either friend removes the other)

const TRANSITIONS = Object.freeze({
    accept: { from: 'pending', to: 'accepted', actor: 'recipient' },
    decline: { from: 'pending', to: 'declined', actor: 'recipient' },
    cancel: { from: 'pending', to: 'cancelled', actor: 'sender' },
});

const sendBody = z.object({
    user: z.string({ error: 'Choose someone to add' }).trim().min(1, { error: 'Choose someone to add' }).max(64),
});
const requestParams = z.object({ requestId: idSchema('Friend request not found') });
const respondBody = z.object({
    action: z.enum(['accept', 'decline', 'cancel'], { error: 'Invalid friend request action' }),
});
const personParams = z.object({ publicId: z.string().min(1).max(64) });

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

function httpError(statusCode, message) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

async function inTransaction(db, work) {
    await exec(db, 'BEGIN IMMEDIATE;');
    try {
        const result = await work();
        await exec(db, 'COMMIT;');
        return result;
    } catch (error) {
        await exec(db, 'ROLLBACK;');
        throw error;
    }
}

// The open (pending or accepted) request between two people, if any.
async function openRequestBetween(db, email, otherEmail) {
    return get(
        db,
        `SELECT * FROM Friend_Request
         WHERE status IN ('pending', 'accepted')
           AND ((sender_email = ? AND recipient_email = ?)
             OR (sender_email = ? AND recipient_email = ?))`,
        [email, otherEmail, otherEmail, email],
    );
}

async function setStatus(db, requestId, from, to) {
    const result = await run(
        db,
        `UPDATE Friend_Request
         SET status = ?, updated_at = CURRENT_TIMESTAMP,
             responded_at = CASE WHEN ? IN ('accepted', 'declined') THEN CURRENT_TIMESTAMP ELSE responded_at END
         WHERE request_id = ? AND status = ?`,
        [to, to, requestId, from],
    );
    if (result.changes !== 1) throw httpError(409, 'This friend request has already changed');
}

// After a friendship ends, each person's friends-only listings stop
// reaching the other: their pending rental requests are declined and cart
// items removed. Accepted rentals go ahead.
async function revokeFriendAccess(db, email, otherEmail) {
    for (const [ownerEmail, viewerEmail] of [[email, otherEmail], [otherEmail, email]]) {
        await declineUnreachableRentalRequests(db, { ownerEmail, renterEmail: viewerEmail });
        await removeUnreachableCartItems(db, { ownerEmail, shopperEmail: viewerEmail });
    }
}

function relationshipStatus(request, email) {
    if (!request) return 'none';
    if (request.status === 'accepted') return 'friends';
    return request.sender_email === email ? 'outgoing' : 'incoming';
}

module.exports = (db, { requireUser }) => {
    const router = express.Router();

    async function requireAccount(email) {
        const user = await get(db, `SELECT email FROM User WHERE email = ?`, [email]);
        if (!user) throw httpError(409, 'Complete your profile before adding friends');
        return user;
    }

    // Friends, requests waiting for the user, and requests they sent.
    router.get('/', ...requireUser, asyncRoute(async (req, res) => {
        const email = req.currentUser.email;
        const rows = await all(
            db,
            `SELECT FR.request_id, FR.status, FR.created_at, FR.responded_at,
                    FR.sender_email = ? AS is_sender,
                    Other.public_id, Other.first_name, Other.last_name
             FROM Friend_Request FR
             JOIN User Other
               ON Other.email = CASE WHEN FR.sender_email = ? THEN FR.recipient_email ELSE FR.sender_email END
             WHERE FR.status IN ('pending', 'accepted')
               AND (FR.sender_email = ? OR FR.recipient_email = ?)
             ORDER BY Other.first_name, Other.last_name`,
            [email, email, email, email],
        );

        const friends = [];
        const incoming = [];
        const outgoing = [];
        for (const row of rows) {
            const entry = {
                request_id: row.request_id,
                person: toPublicPerson(row),
                since: row.status === 'accepted' ? row.responded_at : row.created_at,
            };
            if (row.status === 'accepted') friends.push(entry);
            else if (row.is_sender) outgoing.push(entry);
            else incoming.push(entry);
        }
        res.json({ friends, incoming, outgoing });
    }));

    // Where the user stands with one person, for the profile button.
    router.get('/status/:publicId', ...requireUser, validate({ params: personParams }), asyncRoute(async (req, res) => {
        const other = await findUserByPublicId(db, req.params.publicId);
        if (!other) throw httpError(404, 'User not found');
        if (other.email === req.currentUser.email) {
            res.json({ status: 'self', request_id: null });
            return;
        }
        const request = await openRequestBetween(db, req.currentUser.email, other.email);
        res.json({
            status: relationshipStatus(request, req.currentUser.email),
            request_id: request?.request_id ?? null,
        });
    }));

    // Send a request. If the other person already asked, this accepts it.
    router.post('/requests', ...requireUser, validate({ body: sendBody }), asyncRoute(async (req, res) => {
        const email = req.currentUser.email;
        await requireAccount(email);
        const other = await findUserByPublicId(db, req.body.user);
        if (!other) throw httpError(404, 'User not found');
        if (other.email === email) throw httpError(400, 'You cannot add yourself as a friend');

        const outcome = await inTransaction(db, async () => {
            const existing = await openRequestBetween(db, email, other.email);
            if (existing?.status === 'accepted') throw httpError(409, 'You are already friends');
            if (existing && existing.sender_email === email) {
                return { status: 'outgoing', request_id: existing.request_id, created: false };
            }
            if (existing) {
                await setStatus(db, existing.request_id, 'pending', 'accepted');
                return { status: 'friends', request_id: existing.request_id, created: false };
            }
            const created = await run(
                db,
                `INSERT INTO Friend_Request (sender_email, recipient_email) VALUES (?, ?)`,
                [email, other.email],
            );
            return { status: 'outgoing', request_id: created.lastID, created: true };
        });

        const { created, ...body } = outcome;
        res.status(created ? 201 : 200).json(body);
    }));

    // Accept, decline, or cancel a pending request.
    router.patch(
        '/requests/:requestId',
        ...requireUser,
        validate({ params: requestParams, body: respondBody }),
        asyncRoute(async (req, res) => {
            const email = req.currentUser.email;
            const transition = TRANSITIONS[req.body.action];

            const status = await inTransaction(db, async () => {
                const request = await get(
                    db,
                    `SELECT * FROM Friend_Request WHERE request_id = ?`,
                    [req.params.requestId],
                );
                const actorEmail = transition.actor === 'sender' ? request?.sender_email : request?.recipient_email;
                if (!request || actorEmail !== email) {
                    // Requests between other people do not exist for this user.
                    const involved = request && (request.sender_email === email || request.recipient_email === email);
                    throw involved
                        ? httpError(403, `Only the ${transition.actor} can ${req.body.action} this request`)
                        : httpError(404, 'Friend request not found');
                }
                if (request.status !== transition.from) {
                    throw httpError(409, 'This friend request is no longer pending');
                }
                await setStatus(db, request.request_id, transition.from, transition.to);
                return transition.to;
            });

            res.json({ request_id: req.params.requestId, status });
        }),
    );

    // Remove a friend. Their access to friends-only listings ends now.
    router.delete('/:publicId', ...requireUser, validate({ params: personParams }), asyncRoute(async (req, res) => {
        const email = req.currentUser.email;
        const other = await findUserByPublicId(db, req.params.publicId);
        if (!other) throw httpError(404, 'User not found');

        await inTransaction(db, async () => {
            const request = await openRequestBetween(db, email, other.email);
            if (request?.status !== 'accepted') throw httpError(404, 'You are not friends with this person');
            await setStatus(db, request.request_id, 'accepted', 'removed');
            await revokeFriendAccess(db, email, other.email);
        });
        res.status(204).end();
    }));

    return router;
};
