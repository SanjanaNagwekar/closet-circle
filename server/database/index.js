const fs = require('node:fs');
const path = require('node:path');
const sqlite3 = require('sqlite3').verbose();

const SERVER_ROOT = path.join(__dirname, '..');
const DEFAULT_DATABASE_PATH = path.join(SERVER_ROOT, 'data', 'closet-circle.db');
const MIGRATIONS_PATH = path.join(__dirname, 'migrations');
const LEGACY_SETUP_PATH = path.join(SERVER_ROOT, 'databases', 'createdb.sql');

function resolveDatabasePath(environment = process.env) {
    const configuredPath = environment.DATABASE_PATH?.trim();
    const databasePath = configuredPath
        ? path.resolve(SERVER_ROOT, configuredPath)
        : DEFAULT_DATABASE_PATH;

    if (databasePath === path.parse(databasePath).root) {
        throw new Error('DATABASE_PATH cannot point to a filesystem root');
    }

    return databasePath;
}

function openDatabase(databasePath = resolveDatabasePath()) {
    fs.mkdirSync(path.dirname(databasePath), { recursive: true });
    return new sqlite3.Database(databasePath);
}

// A second connection that SQLite will not let write, for the rental
// assistant's tools. The main connection sets the database up.
function openReadOnlyDatabase(databasePath = resolveDatabasePath()) {
    const db = openDatabase(databasePath);
    // Queries made after `serialize` wait for these settings to apply.
    db.serialize();
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA query_only = ON;');
    return db;
}

function exec(db, sql) {
    return new Promise((resolve, reject) => {
        db.exec(sql, (error) => error ? reject(error) : resolve());
    });
}

function get(db, sql, parameters = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, parameters, (error, row) => error ? reject(error) : resolve(row));
    });
}

function all(db, sql, parameters = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, parameters, (error, rows) => error ? reject(error) : resolve(rows));
    });
}

function run(db, sql, parameters = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, parameters, function onRun(error) {
            if (error) {
                reject(error);
                return;
            }
            resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}

const transactionQueues = new WeakMap();

// Runs `work` inside one BEGIN IMMEDIATE transaction: committed when it
// resolves, rolled back when it throws. Every request shares one database
// connection, and SQLite cannot nest transactions, so transactions wait for
// each other here. Do not call `transaction` from inside `work`.
function transaction(db, work) {
    const previous = transactionQueues.get(db) ?? Promise.resolve();
    const current = previous.then(async () => {
        await exec(db, 'BEGIN IMMEDIATE;');
        try {
            const result = await work();
            await exec(db, 'COMMIT;');
            return result;
        } catch (error) {
            await exec(db, 'ROLLBACK;');
            throw error;
        }
    });
    transactionQueues.set(db, current.catch(() => {}));
    return current;
}

function closeDatabase(db) {
    return new Promise((resolve, reject) => {
        db.close((error) => error ? reject(error) : resolve());
    });
}

// `upTo` (a migration file name) stops after that migration. Tests use it
// to build an older schema, add legacy rows, and then run the rest.
async function applyMigrations(db, { upTo } = {}) {
    await exec(db, `
        CREATE TABLE IF NOT EXISTS schema_migrations (
            migration_id TEXT PRIMARY KEY,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
        );
    `);

    const migrationFiles = fs.readdirSync(MIGRATIONS_PATH)
        .filter((fileName) => fileName.endsWith('.sql'))
        .filter((fileName) => !upTo || fileName <= upTo)
        .sort();

    for (const fileName of migrationFiles) {
        const existingMigration = await get(
            db,
            'SELECT migration_id FROM schema_migrations WHERE migration_id = ?',
            [fileName],
        );
        if (existingMigration) continue;

        const migrationSql = fs.readFileSync(path.join(MIGRATIONS_PATH, fileName), 'utf8');
        await exec(db, 'BEGIN IMMEDIATE;');
        try {
            await exec(db, migrationSql);
            await run(
                db,
                'INSERT INTO schema_migrations (migration_id) VALUES (?)',
                [fileName],
            );
            await exec(db, 'COMMIT;');
        } catch (error) {
            await exec(db, 'ROLLBACK;');
            throw new Error(`Migration ${fileName} failed: ${error.message}`);
        }
    }
}

function readDemoSeedSql() {
    const setupSql = fs.readFileSync(LEGACY_SETUP_PATH, 'utf8');
    const marker = '-- INSERT Statements';
    const markerIndex = setupSql.indexOf(marker);
    if (markerIndex === -1) {
        throw new Error(`Could not find seed marker in ${LEGACY_SETUP_PATH}`);
    }
    return setupSql.slice(markerIndex + marker.length).trim();
}

async function seedDatabase(db) {
    const existingUser = await get(db, 'SELECT email FROM User LIMIT 1');
    if (existingUser) return { seeded: false };

    await exec(db, 'BEGIN IMMEDIATE;');
    try {
        await exec(db, readDemoSeedSql());
        await exec(db, 'COMMIT;');
        return { seeded: true };
    } catch (error) {
        await exec(db, 'ROLLBACK;');
        throw new Error(`Demo seed failed: ${error.message}`);
    }
}

async function normalizePendingCarts(db) {
    await exec(db, 'BEGIN IMMEDIATE;');
    try {
        await exec(db, `
            INSERT OR IGNORE INTO Transaction_Listing (
                transaction_id, post_id, intent, unit_price,
                rental_start_date, rental_end_date
            )
            SELECT (
                       SELECT MIN(KeepTransaction.transaction_id)
                       FROM Transactions KeepTransaction
                       WHERE KeepTransaction.email = PendingTransaction.email
                         AND KeepTransaction.status = 'pending'
                   ),
                   PendingListing.post_id,
                   PendingListing.intent,
                   PendingListing.unit_price,
                   PendingListing.rental_start_date,
                   PendingListing.rental_end_date
            FROM Transaction_Listing PendingListing
            JOIN Transactions PendingTransaction USING (transaction_id)
            WHERE PendingTransaction.status = 'pending';

            DELETE FROM Transactions
            WHERE status = 'pending'
              AND transaction_id <> (
                  SELECT MIN(KeepTransaction.transaction_id)
                  FROM Transactions KeepTransaction
                  WHERE KeepTransaction.email = Transactions.email
                    AND KeepTransaction.status = 'pending'
              );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_transactions_pending_user
                ON Transactions(email)
                WHERE status = 'pending';

            -- Legacy seed rows can leave cart items the API would never
            -- accept: rentals (which are requested from the item page), or
            -- a seller's own listing. Checkout rejects either one, which
            -- blocks the whole cart, so remove them.
            DELETE FROM Transaction_Listing
            WHERE transaction_id IN (
                      SELECT transaction_id FROM Transactions WHERE status = 'pending'
                  )
              AND (
                  intent = 'rental'
                  OR EXISTS (
                      SELECT 1
                      FROM Transactions CartOwner
                      JOIN Post ON Post.post_id = Transaction_Listing.post_id
                      WHERE CartOwner.transaction_id = Transaction_Listing.transaction_id
                        AND Post.owner_id = CartOwner.email
                  )
              );
        `);
        await exec(db, 'COMMIT;');
    } catch (error) {
        await exec(db, 'ROLLBACK;');
        throw error;
    }
}

async function initializeDatabase(db, { seed = false } = {}) {
    await exec(db, `
        PRAGMA foreign_keys = ON;
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA busy_timeout = 5000;
    `);
    await applyMigrations(db);
    if (seed) await seedDatabase(db);
    await normalizePendingCarts(db);
}

async function checkDatabase(db) {
    const result = await get(db, 'SELECT 1 AS ready');
    return result?.ready === 1;
}

module.exports = {
    all,
    applyMigrations,
    checkDatabase,
    closeDatabase,
    initializeDatabase,
    openDatabase,
    openReadOnlyDatabase,
    exec,
    get,
    resolveDatabasePath,
    run,
    seedDatabase,
    transaction,
};
