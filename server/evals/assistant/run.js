const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const Anthropic = require('@anthropic-ai/sdk');

process.env.APP_TIMEZONE = 'America/Los_Angeles';

const { SYSTEM_PROMPT } = require('../../assistant/prompt');
const { TOOL_DEFINITIONS } = require('../../assistant/tools');
const { buildDatabase } = require('./catalog');
const { runScenario } = require('./conversation');
const { RESULTS_DIR, costOf, readRows, summarize } = require('./report');

// Runs scenarios against the real Claude API. This costs money.
//
//   npm run eval -- --name pilot --max-cost 1 --reps 1 --scenarios budget-wedding-dress
//   npm run eval -- --name final --max-cost 20 --held-out
//
// Each conversation is saved to results/<name>.jsonl as it finishes. Running
// the same command again picks up where it stopped.

// The most to spend across every run in the results folder, in dollars.
const TOTAL_LIMIT = 30;
// Set aside for each conversation in progress, so the limit is not passed
// while waiting for them.
const RESERVE = 0.25;
const CONCURRENCY = 6;

const { values: args } = parseArgs({
    options: {
        name: { type: 'string' },
        models: { type: 'string', default: 'claude-opus-5-6,claude-haiku-5-5' },
        scenarios: { type: 'string' },
        reps: { type: 'string', default: '3' },
        'max-cost': { type: 'string' },
        'held-out': { type: 'boolean', default: false },
    },
});

function chooseScenarios() {
    const available = [
        ...require('./scenarios'),
        ...(args['held-out'] ? require('./held-out').map((scenario) => ({ ...scenario, heldOut: true })) : []),
    ];
    if (!args.scenarios) return available;
    return args.scenarios.split(',').map((id) => {
        const scenario = available.find((candidate) => candidate.id === id);
        if (!scenario) throw new Error(`There is no scenario "${id}"`);
        return scenario;
    });
}

function append(fileName, row) {
    fs.appendFileSync(path.join(RESULTS_DIR, fileName), `${JSON.stringify(row)}\n`);
}

const totalCost = (rows) => rows.reduce((sum, row) => sum + row.cost, 0);

async function main() {
    const maxCost = Number(args['max-cost']);
    if (!args.name || !(maxCost > 0)) throw new Error('Pass --name and --max-cost (in dollars)');
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY in server/.env');

    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    const fileName = `${args.name}.jsonl`;
    const errorFile = `${args.name}.errors.jsonl`;
    const previous = readRows(fileName);
    // Identifies the exact prompt and tools behind each result.
    const promptId = createHash('sha256')
        .update(SYSTEM_PROMPT + JSON.stringify(TOOL_DEFINITIONS)).digest('hex').slice(0, 12);
    if (previous.some((row) => row.promptId !== promptId)) {
        throw new Error(`The prompt or tools changed since "${args.name}" started. Use a new --name.`);
    }

    const key = (row) => [row.model, row.scenario, row.rep].join('|');
    const finished = new Set(previous.map(key));
    const jobs = [];
    for (let rep = 1; rep <= Number(args.reps); rep += 1) {
        for (const scenario of chooseScenarios()) {
            for (const model of args.models.split(',')) {
                if (!finished.has(key({ model, scenario: scenario.id, rep }))) jobs.push({ model, scenario, rep });
            }
        }
    }

    const spentBefore = totalCost(fs.readdirSync(RESULTS_DIR).filter((name) => name.endsWith('.jsonl')).flatMap(readRows));
    const limit = Math.min(maxCost, TOTAL_LIMIT - spentBefore);
    console.log(`${jobs.length} conversations to run. Spent so far: $${spentBefore.toFixed(2)}. Limit for this run: $${limit.toFixed(2)}.`);

    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-evals-'));
    const templatePath = path.join(workDir, 'template.db');
    await buildDatabase(templatePath);
    const client = new Anthropic({ timeout: 60_000, maxRetries: 4 });
    let spent = 0;
    let running = 0;
    let stopped = false;

    async function worker() {
        while (jobs.length > 0 && !stopped) {
            if (spent + (running + 1) * RESERVE > limit) {
                stopped = true;
                return;
            }
            const { model, scenario, rep } = jobs.shift();
            running += 1;
            try {
                const { failures, replies, logs } = await runScenario(scenario, { client, model, templatePath, workDir });
                const row = {
                    model,
                    scenario: scenario.id,
                    category: scenario.category,
                    heldOut: scenario.heldOut === true,
                    rep,
                    promptId,
                    at: new Date().toISOString(),
                    failures,
                    cost: logs.reduce((sum, log) => sum + costOf(model, log), 0),
                    turns: logs.map((log, index) => ({
                        ...log,
                        reply: replies[index].text ?? replies[index].message,
                        proposal: describeProposal(replies[index].proposal),
                    })),
                };
                spent += row.cost;
                // An API outage says nothing about the assistant. Keep it
                // apart, and try that conversation again next time.
                const outage = logs.some((log) => log.outcome.startsWith('api_error'));
                append(outage ? errorFile : fileName, row);
                console.log(`${outage ? 'API ERROR' : failures.length ? 'FAIL' : 'pass'}  ${model}  ${scenario.id} #${rep}  $${row.cost.toFixed(4)}  ${failures.join('; ')}`);
                // A bad key or request will fail every time.
                if (logs.some((log) => /^api_error_4(?!29)/.test(log.outcome))) stopped = true;
            } finally {
                running -= 1;
            }
        }
    }

    try {
        await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    } finally {
        fs.rmSync(workDir, { recursive: true, force: true });
    }
    if (jobs.length > 0) console.log(`Stopped early with ${jobs.length} conversations left.`);
    console.log(`This run cost $${spent.toFixed(2)}.\n`);
    console.log(summarize(readRows(fileName)));
}

function describeProposal(proposal) {
    if (!proposal) return null;
    const { listing, option, start_date: start, end_date: end, cost } = proposal;
    return { title: listing.title, option, start, end, cost };
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
