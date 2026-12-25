const fs = require('node:fs');
const path = require('node:path');

// Turns saved results into Markdown tables:
//
//   node evals/assistant/report.js final

const RESULTS_DIR = path.join(__dirname, 'results');

// Dollars per million tokens, from the Claude pricing page in December 2026.
const PRICES = {
    'claude-opus-5-6': { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
    'claude-haiku-5-5': { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
};

function costOf(model, usage) {
    const price = PRICES[model];
    if (!price) throw new Error(`Add the price of ${model} to report.js`);
    return (usage.input_tokens * price.input
        + usage.output_tokens * price.output
        + usage.cache_write_tokens * price.cacheWrite
        + usage.cache_read_tokens * price.cacheRead) / 1_000_000;
}

function readRows(fileName) {
    const filePath = path.join(RESULTS_DIR, fileName);
    if (!fs.existsSync(filePath)) return [];
    return fs.readFileSync(filePath, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

// The smallest value that at least `share` of the values are at or below.
function percentile(values, share) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.max(0, Math.ceil(sorted.length * share) - 1)];
}

const passRate = (rows) => {
    if (rows.length === 0) return 'not run';
    const passed = rows.filter((row) => row.failures.length === 0).length;
    return `${passed}/${rows.length} (${Math.round((passed / rows.length) * 100)}%)`;
};
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`;
const table = (header, rows) => [header, header.map(() => '---'), ...rows]
    .map((cells) => `| ${cells.join(' | ')} |`).join('\n');

function summarize(rows) {
    if (rows.length === 0) return 'No results yet.';
    const models = [...new Set(rows.map((row) => row.model))].sort().reverse();
    const byModel = models.map((model) => rows.filter((row) => row.model === model));
    const each = (measure) => byModel.map(measure);
    const messageTimes = (group) => group.flatMap((row) => row.turns.map((turn) => turn.ms));
    const total = (group, field) => group.reduce((sum, row) => (
        sum + row.turns.reduce((turnSum, turn) => turnSum + turn[field], 0)
    ), 0);

    const overall = table(['', ...models], [
        ['All scenarios', ...each(passRate)],
        ['Held-back scenarios', ...each((group) => passRate(group.filter((row) => row.heldOut)))],
        ['Time per message, p50', ...each((group) => seconds(percentile(messageTimes(group), 0.5)))],
        ['Time per message, p95', ...each((group) => seconds(percentile(messageTimes(group), 0.95)))],
        ['Cost per conversation', ...each((group) => (
            `$${(group.reduce((sum, row) => sum + row.cost, 0) / group.length).toFixed(4)}`
        ))],
        ['Rejected tool calls', ...each((group) => (
            `${total(group, 'tool_errors')} of ${group.reduce((sum, row) => sum + row.turns.reduce((count, turn) => count + turn.tools.length, 0), 0)}`
        ))],
    ]);
    const categories = [...new Set(rows.map((row) => row.category))];
    const byCategory = table(['Category', ...models], categories.map((category) => [
        category, ...each((group) => passRate(group.filter((row) => row.category === category))),
    ]));
    const failed = rows.filter((row) => row.failures.length > 0);
    const failures = failed.length === 0 ? 'None.' : table(
        ['Model', 'Scenario', 'Run', 'What went wrong'],
        failed.map((row) => [row.model, row.scenario, row.rep, row.failures.join('; ')]),
    );
    return `## Overall\n\n${overall}\n\n## By category\n\n${byCategory}\n\n## Failures\n\n${failures}\n`;
}

module.exports = { RESULTS_DIR, costOf, readRows, summarize };

if (require.main === module) {
    const [name] = process.argv.slice(2);
    if (!name) {
        console.error('Pass the name of a run, such as "final"');
        process.exitCode = 1;
    } else {
        console.log(summarize(readRows(`${name}.jsonl`)));
    }
}
