const Anthropic = require('@anthropic-ai/sdk');
const express = require('express');
const { createConversations } = require('../assistant/conversations');
const { TurnError, newStats, runTurn } = require('../assistant/loop');
const { asyncRoute, httpError } = require('../http');
const { searchListings } = require('../listing-data');
const { validate, z } = require('../validation');

// Chat with the rental assistant. Nothing here changes a cart or a rental
// request: the shopper approves a proposal through the ordinary routes in
// cart.js and bookings.js.

const DEFAULT_MODEL = 'claude-opus-5-6';
const TURN_TIMEOUT_MS = 120_000;
const MAX_CARDS = 4;
const UNAVAILABLE = 'The assistant is not available right now. You can still browse and rent from Explore.';

const messageBody = z.object({
    conversationId: z.uuid({ error: 'This chat has ended. Start a new one.' }).optional(),
    message: z.string({ error: 'Write a message first' }).trim()
        .min(1, { error: 'Write a message first' })
        .max(1000, { error: 'Messages can be up to 1,000 characters' }),
});

// A short name for the log and a message for the shopper.
function explainFailure(error) {
    if (error instanceof TurnError) return { outcome: error.outcome, message: error.message };
    if (error instanceof Anthropic.APIUserAbortError) {
        return { outcome: 'stopped', message: 'That took too long. Please try again.' };
    }
    if (error instanceof Anthropic.APIError) {
        const busy = error.status === 429 || error.status === 529;
        return {
            outcome: `api_error_${error.status ?? 'connection'}`,
            message: busy ? 'The assistant is busy right now. Please try again in a minute.' : UNAVAILABLE,
        };
    }
    return { outcome: 'error', message: 'Something went wrong. Please try again.' };
}

// `readDb` is a read-only connection, so nothing Claude does through its
// tools can change data. `client` is null when there is no API key.
module.exports = (readDb, { requireUser }, {
    client,
    model = DEFAULT_MODEL,
    limiter = [],
    now = () => new Date(),
    log = (entry) => console.log(JSON.stringify(entry)),
} = {}) => {
    const router = express.Router();
    const conversations = createConversations();

    // Full listing cards for the browser, in the order of `postIds`.
    async function loadCards(postIds, email) {
        if (postIds.length === 0) return [];
        const { listings } = await searchListings(readDb, email, {
            filters: { postIds },
            limit: postIds.length,
        });
        return postIds.map((id) => listings.find((listing) => listing.post_id === id)).filter(Boolean);
    }

    // The items Claude looked at closely, or the top search results if it
    // only searched. The proposed item has its own card.
    async function buildCards(turn, email) {
        const { listing_id: proposedId, ...proposal } = turn.proposal ?? {};
        const compared = [...new Set(turn.checked.length ? turn.checked : turn.found)]
            .filter((id) => id !== proposedId)
            .slice(0, MAX_CARDS);
        const listings = await loadCards(compared, email);
        const [listing] = await loadCards(proposedId ? [proposedId] : [], email);
        return { listings, proposal: listing ? { ...proposal, listing } : null };
    }

    // Answers with one JSON object per line: `progress` while tools run, then
    // a `reply` or an `error`.
    router.post(
        '/messages',
        ...requireUser,
        limiter,
        validate({ body: messageBody }),
        asyncRoute(async (req, res) => {
            const { email } = req.currentUser;
            if (!client) throw httpError(503, UNAVAILABLE);
            const conversation = conversations.claim(req.body.conversationId, email, now());

            // Stop paying for an answer nobody is waiting for.
            const disconnected = new AbortController();
            res.on('close', () => disconnected.abort());

            res.set({ 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
            const send = (event) => res.write(`${JSON.stringify(event)}\n`);
            send({ type: 'progress', message: 'Thinking' });

            const startedAt = performance.now();
            const stats = newStats();
            const turn = { found: [], checked: [], proposal: null };
            let outcome = 'answered';
            try {
                const { messages, reply } = await runTurn({
                    client,
                    model,
                    messages: conversation.messages,
                    text: req.body.message,
                    context: { db: readDb, email, now: now(), turn },
                    stats,
                    signal: AbortSignal.any([disconnected.signal, AbortSignal.timeout(TURN_TIMEOUT_MS)]),
                    onProgress: (message) => send({ type: 'progress', message }),
                });
                const cards = await buildCards(turn, email);
                conversation.messages = messages;
                conversation.count += 1;
                send({ type: 'reply', conversationId: conversation.id, text: reply, ...cards });
            } catch (error) {
                const failure = explainFailure(error);
                outcome = failure.outcome;
                // API errors are left out of the log because they can quote
                // the conversation.
                if (outcome === 'error') console.error(error);
                send({ type: 'error', conversationId: conversation.id, message: failure.message });
            } finally {
                conversations.release(conversation, now());
                res.end();
                const ms = Math.round(performance.now() - startedAt);
                log({ event: 'assistant_turn', model, outcome, ms, ...stats });
            }
        }),
    );

    return router;
};
