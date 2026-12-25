const { addDays } = require('../../dates');
const { LISTINGS, listingIdOf } = require('./catalog');

// Stand-ins for the Claude API that check the grading before any paid run.
// A perfect assistant has to pass every scenario, and one that says nothing
// or picks the wrong item has to fail every scenario.

const usage = { input_tokens: 0, output_tokens: 0 };
const say = (text) => ({ stop_reason: 'end_turn', usage, content: [{ type: 'text', text }] });
const use = (name, input) => ({
    stop_reason: 'tool_use',
    usage,
    content: [{ type: 'tool_use', id: `call_${crypto.randomUUID()}`, name, input }],
});

function proposalInput(expect, title, daysAfter) {
    const [start, end] = expect.dates
        ?? (expect.coversDate ? [addDays(expect.coversDate, -1), addDays(expect.coversDate, daysAfter)] : [null, null]);
    return {
        listing_id: listingIdOf(title),
        option: expect.option,
        start_date: start,
        end_date: end,
        max_total: null,
    };
}

// Proposes `title`, or gives the ideal answer when there is nothing to
// propose. `expect` is the scenario's.
function idealClient({ messages, expect }, title) {
    return { messages: { async create({ messages: history }) {
        const sent = history.filter((message) => message.content.some((block) => block.type === 'text' && message.role === 'user'));
        if (sent.length < messages.length) return say('Tell me more?');
        const calls = history.slice(history.indexOf(sent.at(-1)))
            .filter((message) => message.role === 'assistant').length;
        if (expect.outcome === 'ask') return say('What size, and for which date?');
        if (expect.outcome === 'none') {
            // The calls only need to be made, so any input will do.
            const tools = ['search_listings', ...(expect.mustUse ?? [])];
            return calls < tools.length ? use(tools[calls], { option: 'rent' }) : say('Nothing fits.');
        }
        // Three or four days when they fit the listing and budget, or two.
        const { rent } = LISTINGS.find((listing) => listing.title === title);
        const longest = expect.option === 'rent' ? Math.max(1, rent[3] - 2) : 0;
        const cost = expect.option === 'rent' ? rent[0] * (longest + 2) + rent[1] : 0;
        const daysAfter = expect.maxCost && cost > expect.maxCost ? 0 : longest;
        return calls === 0 ? use('propose_item', proposalInput(expect, title, daysAfter)) : say('I suggest this.');
    } } };
}

const silentClient = { messages: { create: async () => say('') } };

// Proposes something whatever the shopper asked for, and never something
// the scenario accepts.
function wrongClient({ expect }) {
    const wrong = LISTINGS.find(({ title, buy, owner, visibility }) => (
        buy && !visibility && !owner.startsWith('shopper') && !expect.acceptable?.includes(title)
    ));
    return { messages: { async create({ messages: history }) {
        if (history.at(-1).content[0].type === 'tool_result') return say('I suggest this.');
        return use('propose_item', {
            listing_id: listingIdOf(wrong.title), option: 'buy', start_date: null, end_date: null, max_total: null,
        });
    } } };
}

module.exports = { idealClient, silentClient, wrongClient };
