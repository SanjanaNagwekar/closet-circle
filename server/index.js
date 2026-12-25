const Anthropic = require('@anthropic-ai/sdk');
const express = require("express");
const cors = require("cors");
const { authErrorHandler, createAuth } = require('./auth');
const { createImageUpload, resolveUploadsPath } = require('./listing-storage');
const {
    checkDatabase,
    closeDatabase,
    get,
    initializeDatabase,
    openDatabase,
    openReadOnlyDatabase,
    resolveDatabasePath,
    run,
} = require('./database');
const { findUserByPublicId, toPublicProfile } = require('./public-data');
const { validate, z } = require('./validation');
const { appTimeZone } = require('./dates');
const { createSecurity, trustProxyHops } = require('./security');

function asyncRoute(handler) {
    return (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
}

const port = Number(process.env.PORT) || 8800;
const host = process.env.HOST || '127.0.0.1';
const clientOrigins = new Set(
    (process.env.CLIENT_ORIGINS || process.env.CLIENT_ORIGIN || 'http://localhost:3000')
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
);
const databasePath = resolveDatabasePath();
const uploadsPath = resolveUploadsPath(databasePath);
const timeZone = appTimeZone();
const security = createSecurity();
const baseAuth = createAuth();
// Every authenticated route also passes the per-user write limiter, which
// only counts POST, PUT, PATCH, and DELETE requests.
const apiAuth = {
    ...baseAuth,
    requireUser: [...baseAuth.requireUser, security.writeLimiter],
};

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', trustProxyHops());
app.use(security.helmet);
app.use('/api', security.apiLimiter);

var profileRouter = require("./routes/profile");
const assistantRouter = require('./routes/assistant');
const bookingsRouter = require('./routes/bookings');
const cartRouter = require('./routes/cart');
const listingsRouter = require('./routes/listings');
const rentalsRouter = require('./routes/rentals');
const friendsRouter = require('./routes/friends');
const marketplaceRouter = require('./routes/marketplace');

app.use(express.json());

// cors enables communication from front end to back end
app.use(cors({
    origin(origin, callback) {
        if (!origin || clientOrigins.has(origin)) {
            callback(null, true);
            return;
        }
        callback(new Error(`Origin is not allowed by CORS: ${origin}`));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    credentials: true,
}));

const db = openDatabase(databasePath);
const readDb = openReadOnlyDatabase(databasePath);
// Without a key, the assistant says it is unavailable and the rest of the
// site works as usual.
const anthropic = process.env.ANTHROPIC_API_KEY ? new Anthropic({ timeout: 60_000 }) : null;

app.use('/api/uploads', express.static(uploadsPath, {
    dotfiles: 'deny',
    immutable: true,
    index: false,
    maxAge: '1y',
}));
app.use('/api/profile/cart', cartRouter(db, apiAuth));
app.use('/api/profile/rentals', rentalsRouter(db, apiAuth));
app.use(
    '/api/profile/listings',
    listingsRouter(db, apiAuth, {
        imageUpload: createImageUpload(uploadsPath),
        uploadLimiter: security.uploadLimiter,
        uploadsPath,
    }),
);
app.use("/api/profile", profileRouter(db, apiAuth));
app.use('/api/friends', friendsRouter(db, apiAuth));
app.use('/api/assistant', assistantRouter(readDb, apiAuth, {
    client: anthropic,
    model: process.env.ASSISTANT_MODEL || undefined,
    limiter: security.assistantLimiter,
}));
app.use('/api', bookingsRouter(db, apiAuth));
app.use('/api', marketplaceRouter(db, apiAuth));

app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'closet-circle-api' });
});

app.get('/ready', async (req, res) => {
    try {
        const ready = await checkDatabase(db) && apiAuth.configured;
        res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not-ready' });
    } catch (error) {
        res.status(503).json({ status: 'not-ready', error: error.message });
    }
});

// Default endpoint
app.get('/', (req, res) => {
    res.json("hello this is the backend")
})

// Completes account setup for a newly authenticated user.
app.post('/api/users/new', ...apiAuth.requireUser, asyncRoute(async (req, res) => {
    const { first_name, last_name, bio } = req.body;
    await run(
        db,
        `INSERT INTO User (email, first_name, last_name, bio) VALUES (?, ?, ?, ?)`,
        [req.currentUser.email, first_name, last_name, bio],
    );
    const user = await get(db, `SELECT public_id FROM User WHERE email = ?`, [req.currentUser.email]);
    res.status(201).json({ public_id: user.public_id });
}));

// The signed-in user's own account. 404 means account setup is not complete.
app.get('/api/users/me', ...apiAuth.requireUser, asyncRoute(async (req, res) => {
    const user = await get(
        db,
        `SELECT email, public_id, first_name, last_name, join_date, bio,
                default_rent_visibility, default_sale_visibility
         FROM User WHERE email = ?`,
        [req.currentUser.email],
    );
    if (!user) {
        res.status(404).json({ error: 'Account setup is not complete' });
        return;
    }
    res.json({
        user: {
            ...toPublicProfile(user),
            email: user.email,
            listing_defaults: {
                rent_visibility: user.default_rent_visibility,
                sale_visibility: user.default_sale_visibility,
            },
        },
    });
}));

// Who new listings are shown to by default (Settings).
const visibilitySchema = z.enum(['public', 'friends', 'off'], { error: 'Choose public, friends only, or off' });
const listingDefaultsBody = z.object({
    rent_visibility: visibilitySchema,
    sale_visibility: visibilitySchema,
});
app.put(
    '/api/users/me/listing-defaults',
    ...apiAuth.requireUser,
    validate({ body: listingDefaultsBody }),
    asyncRoute(async (req, res) => {
        const result = await run(
            db,
            `UPDATE User SET default_rent_visibility = ?, default_sale_visibility = ? WHERE email = ?`,
            [req.body.rent_visibility, req.body.sale_visibility, req.currentUser.email],
        );
        if (result.changes === 0) {
            res.status(404).json({ error: 'Account setup is not complete' });
            return;
        }
        res.json({ listing_defaults: req.body });
    }),
);

// Public profile, addressed by public ID rather than email.
app.get('/api/users/:publicId', asyncRoute(async (req, res) => {
    const user = await findUserByPublicId(db, req.params.publicId);
    if (!user) {
        res.status(404).json({ error: 'User not found' });
        return;
    }
    // Who someone's friends are stays private; only the count is shown.
    const { friend_count: friendCount } = await get(
        db,
        `SELECT COUNT(*) AS friend_count FROM Friendship WHERE email = ?`,
        [user.email],
    );
    res.json({ user: { ...toPublicProfile(user), friend_count: friendCount } });
}));

app.use(authErrorHandler);

app.use((error, req, res, next) => {
    // Refusals like "not found" are part of normal use.
    if (!error.statusCode || error.statusCode >= 500) console.error(error);
    res.status(error.statusCode || 500).json({
        error: error.statusCode ? error.message : 'Internal server error',
    });
});


let server;

async function startServer() {
    const seedOnStart = process.env.SEED_DATABASE_ON_START === 'true';
    await initializeDatabase(db, { seed: seedOnStart });

    return new Promise((resolve, reject) => {
        server = app.listen(port, host, () => {
            console.log(`Server is running on http://${host}:${port}`);
            console.log(`Database: ${databasePath}`);
            console.log(`Timezone: ${timeZone}`);
            console.log(`Uploads: ${uploadsPath}`);
            console.log(`Authentication: ${apiAuth.configured ? 'configured' : 'not configured'}`);
            console.log(`Rental assistant: ${anthropic ? 'configured' : 'not configured'}`);
            resolve(server);
        });
        server.once('error', reject);
    });
}

async function shutdown(signal) {
    console.log(`Received ${signal}; shutting down`);
    if (server) {
        await new Promise((resolve) => server.close(resolve));
    }
    await closeDatabase(readDb);
    await closeDatabase(db);
}

if (require.main === module) {
    startServer().catch((error) => {
        console.error('Failed to start server:', error);
        process.exitCode = 1;
    });

    for (const signal of ['SIGINT', 'SIGTERM']) {
        process.once(signal, () => {
            shutdown(signal)
                .then(() => process.exit(0))
                .catch((error) => {
                    console.error('Failed to shut down cleanly:', error);
                    process.exit(1);
                });
        });
    }
}

module.exports = { app, startServer };
