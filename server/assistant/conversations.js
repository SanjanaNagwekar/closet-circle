const { randomUUID } = require('node:crypto');
const { httpError } = require('../http');

// Conversations live in memory on the server. The browser only holds an ID,
// so it cannot rewrite what was said or fake a tool result, and no chat text
// is stored in the database. A restart ends every conversation, which is
// acceptable for a single API instance.

const IDLE_MS = 30 * 60 * 1000;
const MAX_MESSAGES = 20;
const MAX_CONVERSATIONS = 500;

function createConversations() {
    const conversations = new Map();

    function removeIdle(now) {
        for (const [id, conversation] of conversations) {
            if (!conversation.busy && now - conversation.lastUsed > IDLE_MS) conversations.delete(id);
        }
    }

    function start(email) {
        if (conversations.size >= MAX_CONVERSATIONS) {
            throw httpError(503, 'The assistant is busy right now. Please try again in a few minutes.');
        }
        const conversation = { id: randomUUID(), email, messages: [], count: 0, busy: false };
        conversations.set(conversation.id, conversation);
        return conversation;
    }

    return {
        // Continues the conversation with this ID, or starts one if there is
        // no ID. Someone else's conversation gets the same answer as a
        // missing one. Call `release` when the turn is over.
        claim(id, email, now) {
            removeIdle(now);
            const conversation = id ? conversations.get(id) : start(email);
            if (conversation?.email !== email) {
                throw httpError(404, 'This chat has ended. Start a new one.');
            }
            if (conversation.busy) {
                throw httpError(409, 'Wait for the current answer before sending another message.');
            }
            if (conversation.count >= MAX_MESSAGES) {
                throw httpError(409, 'This chat has reached its limit. Start a new one.');
            }
            conversation.busy = true;
            conversation.lastUsed = now;
            return conversation;
        },

        release(conversation, now) {
            conversation.busy = false;
            conversation.lastUsed = now;
        },
    };
}

module.exports = { IDLE_MS, MAX_MESSAGES, createConversations };
