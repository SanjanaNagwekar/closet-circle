const { longDate, today } = require('../dates');
const { SYSTEM_PROMPT } = require('./prompt');
const { TOOL_DEFINITIONS, findTool, runTool } = require('./tools');

// One turn of the conversation: the shopper's message goes in, Claude calls
// tools until it has an answer, and the answer comes out.

const MAX_STEPS = 8;
const MAX_TOKENS = 8000;

// Why a turn ended without an answer, in words for the shopper.
const STOPPED_EARLY = {
    refusal: "I can't help with that request. Try asking about an item you want to rent or buy.",
    max_tokens: 'That answer got too long. Try asking for something more specific.',
};

class TurnError extends Error {
    constructor(outcome) {
        super(STOPPED_EARLY[outcome] || "I couldn't finish that answer. Please try again.");
        this.outcome = outcome;
    }
}

// `messages` is the conversation so far and is never changed here. The new
// history is returned, so a turn that fails leaves the old one intact and
// the shopper can try again. Earlier messages are always sent back exactly
// as they were: the API rejects a history that has been edited.
async function runTurn({ client, model, messages, text, context, stats, signal, onProgress = () => {} }) {
    const date = today({ now: context.now });
    const history = [...messages, {
        role: 'user',
        content: [
            { type: 'text', text: `Today is ${longDate(date)} (${date}).` },
            { type: 'text', text },
        ],
    }];

    for (let step = 1; step <= MAX_STEPS; step += 1) {
        const response = await client.messages.create({
            model,
            max_tokens: MAX_TOKENS,
            system: SYSTEM_PROMPT,
            tools: TOOL_DEFINITIONS,
            // The last step has to be an answer, using what it has so far.
            tool_choice: { type: step === MAX_STEPS ? 'none' : 'auto' },
            output_config: { effort: 'medium' },
            cache_control: { type: 'ephemeral' },
            messages: history,
        }, { signal });
        recordUsage(stats, response.usage);
        history.push({ role: 'assistant', content: response.content });

        if (response.stop_reason === 'end_turn') {
            const reply = response.content
                .filter((block) => block.type === 'text')
                .map((block) => block.text)
                .join('\n')
                .trim();
            if (!reply && !context.turn.proposal) throw new TurnError('empty');
            return { messages: history, reply: reply || 'Here is my suggestion.' };
        }
        // Tool calls are only safe to run when they are the reason Claude
        // stopped. After a refusal or a cut-off answer they may be incomplete.
        if (response.stop_reason !== 'tool_use') throw new TurnError(response.stop_reason);

        // All the results go back in one message.
        const results = [];
        for (const call of response.content.filter((block) => block.type === 'tool_use')) {
            const tool = findTool(call.name);
            if (tool) onProgress(tool.progress);
            const result = await runTool(call, context);
            stats.tools.push(call.name);
            if (result.is_error) stats.tool_errors += 1;
            results.push(result);
        }
        history.push({ role: 'user', content: results });
    }
    throw new TurnError('too_many_steps');
}

function newStats() {
    return {
        steps: 0,
        tools: [],
        tool_errors: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_write_tokens: 0,
        cache_read_tokens: 0,
    };
}

function recordUsage(stats, usage) {
    stats.steps += 1;
    stats.input_tokens += usage.input_tokens;
    stats.output_tokens += usage.output_tokens;
    stats.cache_write_tokens += usage.cache_creation_input_tokens ?? 0;
    stats.cache_read_tokens += usage.cache_read_input_tokens ?? 0;
}

module.exports = { MAX_STEPS, TurnError, newStats, runTurn };
