const helmet = require('helmet');
const { ipKeyGenerator, rateLimit } = require('express-rate-limit');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const MINUTE = 60 * 1000;

function positiveInteger(value, fallback) {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

// Most browser traffic reaches the API through the Next.js proxy, so many
// users can share one IP address. Write and upload limits are therefore keyed
// by the signed-in user (from the verified access token), and fall back to
// the IP address only when no user is attached.
function userOrIpKey(req) {
    const userId = req.currentUser?.auth0Id || req.currentUser?.email;
    return userId ? `user:${userId}` : `ip:${ipKeyGenerator(req.ip || '')}`;
}

function limiter({ windowMs, limit, message, ...options }) {
    return rateLimit({
        windowMs,
        limit,
        standardHeaders: 'draft-8',
        legacyHeaders: false,
        message: { error: message },
        ...options,
    });
}

// Rate limits are configurable so that tests (and a busy launch day) can
// adjust them without code changes. Defaults suit a small beta.
function createSecurity(environment = process.env) {
    const helmetMiddleware = helmet({
        // Listing images are served from /api/uploads. Allow other origins
        // (the Next.js site) to embed them; JSON responses are still
        // protected by CORS.
        crossOriginResourcePolicy: { policy: 'cross-origin' },
    });

    // Every /api request, keyed by IP. Generous because the Next.js proxy
    // sends many users' requests from a small number of addresses.
    const apiLimiter = limiter({
        windowMs: MINUTE,
        limit: positiveInteger(environment.RATE_LIMIT_API_PER_MINUTE, 600),
        message: 'Too many requests. Please wait a moment and try again.',
    });

    // Authenticated writes (POST, PUT, PATCH, DELETE), keyed by user.
    const writeLimiter = limiter({
        windowMs: 15 * MINUTE,
        limit: positiveInteger(environment.RATE_LIMIT_WRITES_PER_15_MINUTES, 120),
        message: 'You are making changes too quickly. Please wait a few minutes and try again.',
        keyGenerator: userOrIpKey,
        skip: (req) => SAFE_METHODS.has(req.method),
    });

    // Image uploads (creating or editing a listing), keyed by user.
    const uploadLimiter = limiter({
        windowMs: 60 * MINUTE,
        limit: positiveInteger(environment.RATE_LIMIT_UPLOADS_PER_HOUR, 30),
        message: 'Upload limit reached. Please try again in an hour.',
        keyGenerator: userOrIpKey,
    });

    // Messages to the rental assistant, keyed by user. Each one costs money.
    const assistantLimiter = limiter({
        windowMs: 60 * MINUTE,
        limit: positiveInteger(environment.RATE_LIMIT_ASSISTANT_PER_HOUR, 30),
        message: 'You have reached the hourly message limit for the assistant. Please try again later.',
        keyGenerator: userOrIpKey,
    });

    return { apiLimiter, assistantLimiter, helmet: helmetMiddleware, uploadLimiter, writeLimiter };
}

// Number of reverse proxies in front of the API (Railway adds one), so that
// req.ip is the connecting client rather than the proxy. 0 when running
// locally without a proxy.
function trustProxyHops(environment = process.env) {
    const hops = Number(environment.TRUST_PROXY_HOPS ?? 0);
    return Number.isInteger(hops) && hops >= 0 ? hops : 0;
}

module.exports = { createSecurity, trustProxyHops };
