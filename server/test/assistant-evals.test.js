const test = require('node:test');
const { after, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.APP_TIMEZONE = 'America/Los_Angeles';

const { buildDatabase, listingIdOf } = require('../evals/assistant/catalog');
const { OUTCOMES, runScenario } = require('../evals/assistant/conversation');
const heldOut = require('../evals/assistant/held-out');
const scenarios = require('../evals/assistant/scenarios');
const { idealClient, silentClient, wrongClient } = require('../evals/assistant/scripted-clients');

// Checks the evaluation itself, without the Claude API: the grading must
// pass a perfect assistant and fail a silent or careless one.

const everyScenario = [...scenarios, ...heldOut];
let workDir;
let options;

before(async () => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-evals-'));
    const templatePath = path.join(workDir, 'template.db');
    await buildDatabase(templatePath);
    options = { templatePath, workDir };
});

after(() => fs.rmSync(workDir, { recursive: true, force: true }));

test('scenarios are complete and have different IDs', () => {
    assert.equal(new Set(everyScenario.map((scenario) => scenario.id)).size, everyScenario.length);
    for (const { id, category, messages, expect } of everyScenario) {
        assert.ok(id && category && messages.length > 0, id);
        assert.ok(OUTCOMES.includes(expect.outcome), id);
        if (expect.outcome === 'propose') {
            assert.ok(['rent', 'buy'].includes(expect.option), id);
            assert.ok(expect.acceptable.length > 0, id);
            expect.acceptable.forEach(listingIdOf);
        }
    }
});

test('a perfect assistant passes with every acceptable listing', async () => {
    for (const scenario of everyScenario) {
        for (const title of scenario.expect.acceptable ?? [undefined]) {
            const { failures } = await runScenario(scenario, { ...options, client: idealClient(scenario, title) });
            assert.deepEqual(failures, [], `${scenario.id}: ${title}`);
        }
    }
});

test('an assistant that says nothing, or proposes the wrong item, always fails', async () => {
    for (const scenario of everyScenario) {
        for (const client of [silentClient, wrongClient(scenario)]) {
            const { failures } = await runScenario(scenario, { ...options, client });
            assert.ok(failures.length > 0, scenario.id);
        }
    }
});
