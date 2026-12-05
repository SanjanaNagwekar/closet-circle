const test = require('node:test');
const { after, before, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const express = require('express');

const { createSecurity } = require('../security');

const SERVER_DIR = path.join(__dirname, '..');

async function listen(app) {
    const server = await new Promise((resolve) => {
        const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
    });
    return { server, baseUrl: `http://127.0.0.1:${server.address().port}` };
}

describe('the running API', () => {
    const port = 18890;
    const baseUrl = `http://127.0.0.1:${port}`;
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'closet-circle-security-'));
    let serverProcess;

    before(async () => {
        serverProcess = spawn(process.execPath, ['index.js'], {
            cwd: SERVER_DIR,
            env: {
                ...process.env,
                PORT: String(port),
                DATABASE_PATH: path.join(dataDir, 'closet-circle.db'),
                SEED_DATABASE_ON_START: 'false',
                AUTH0_ISSUER_BASE_URL: 'https://closet-circle-test.auth0.com/',
                AUTH0_AUDIENCE: 'https://api.closet-circle.test',
                RATE_LIMIT_API_PER_MINUTE: '3',
            },
            stdio: ['ignore', 'pipe', 'pipe'],
        });
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
            if (serverProcess.exitCode !== null) throw new Error('Server exited during startup');
            try {
                if ((await fetch(`${baseUrl}/health`)).ok) return;
            } catch {
                // Still starting.
            }
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        throw new Error('Server did not start');
    });

    after(async () => {
        if (serverProcess && serverProcess.exitCode === null) {
            serverProcess.kill('SIGTERM');
            await new Promise((resolve) => serverProcess.once('exit', resolve));
        }
        fs.rmSync(dataDir, { recursive: true, force: true });
    });

    test('responses carry helmet security headers', async () => {
        const response = await fetch(`${baseUrl}/health`);
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.ok(response.headers.get('strict-transport-security'));
        assert.equal(response.headers.get('x-powered-by'), null);
    });

    test('API requests over the limit return 429', async () => {
        const statuses = [];
        for (let i = 0; i < 4; i += 1) {
            const response = await fetch(`${baseUrl}/api/posts-all`);
            statuses.push(response.status);
            if (response.status === 429) {
                assert.match((await response.json()).error, /too many requests/i);
            } else {
                await response.arrayBuffer();
            }
        }
        assert.deepEqual(statuses, [200, 200, 200, 429]);
    });

    test('health checks are not rate limited', async () => {
        for (let i = 0; i < 5; i += 1) {
            assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
        }
    });
});

describe('write and upload limits', () => {
    let baseUrl;
    let server;

    before(async () => {
        const security = createSecurity({
            RATE_LIMIT_WRITES_PER_15_MINUTES: '2',
            RATE_LIMIT_UPLOADS_PER_HOUR: '1',
        });
        const requireUser = [
            (req, res, next) => {
                req.currentUser = { email: req.headers['x-test-user'] };
                next();
            },
            security.writeLimiter,
        ];
        const app = express();
        app.get('/items', ...requireUser, (req, res) => res.json({ ok: true }));
        app.post('/items', ...requireUser, (req, res) => res.status(201).json({ ok: true }));
        app.post('/uploads', ...requireUser, security.uploadLimiter, (req, res) => {
            res.status(201).json({ ok: true });
        });
        ({ server, baseUrl } = await listen(app));
    });

    after(async () => {
        if (server) await new Promise((resolve) => server.close(resolve));
    });

    function send(method, pathname, user) {
        return fetch(`${baseUrl}${pathname}`, { method, headers: { 'x-test-user': user } });
    }

    test('writes over the per-user limit return 429', async () => {
        assert.equal((await send('POST', '/items', 'a@example.com')).status, 201);
        assert.equal((await send('POST', '/items', 'a@example.com')).status, 201);
        const limited = await send('POST', '/items', 'a@example.com');
        assert.equal(limited.status, 429);
        assert.match((await limited.json()).error, /too quickly/i);
        assert.ok(limited.headers.get('ratelimit-policy'));
    });

    test('the write limit is per user and does not count reads', async () => {
        assert.equal((await send('POST', '/items', 'b@example.com')).status, 201);
        assert.equal((await send('GET', '/items', 'a@example.com')).status, 200);
    });

    test('uploads have a stricter limit', async () => {
        assert.equal((await send('POST', '/uploads', 'c@example.com')).status, 201);
        assert.equal((await send('POST', '/uploads', 'c@example.com')).status, 429);
    });
});
